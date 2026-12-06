const dns = require('dns');

// SECURITY: this tool makes outbound HTTP requests from the server, so it is
// the one place where a chat message turns into network traffic to a host the
// model chooses. Two guards keep that from becoming a way to probe the
// machine or its network:
//   * only http and https are allowed, and
//   * hostnames are resolved first and refused when they point at a loopback,
//     private, link-local or otherwise non-public address.
// Like the shell and file tools it is enabled outside production by default
// and must be opted into in production.
const DEFAULT_TIMEOUT_MS = 15000;
const MIN_TIMEOUT_MS = 500;
const MAX_TIMEOUT_MS = 60000;
const DEFAULT_MAX_BYTES = 200000;
const MAX_BYTES_CEILING = 5 * 1024 * 1024;
const MAX_REDIRECTS = 5;

function isWebToolEnabled() {
  const raw = String(process.env.INITIUM_WEB_TOOL_ENABLED || '').trim().toLowerCase();
  if (raw === '1' || raw === 'true' || raw === 'yes' || raw === 'on') return true;
  if (raw === '0' || raw === 'false' || raw === 'no' || raw === 'off') return false;
  return process.env.NODE_ENV !== 'production';
}

function resolveMaxBytes(value) {
  const requested = Math.floor(Number(value));
  const limit = Number.isFinite(requested) && requested > 0 ? requested : DEFAULT_MAX_BYTES;
  if (limit > MAX_BYTES_CEILING) {
    throw new Error(`max_bytes is too large (${limit}; the ceiling is ${MAX_BYTES_CEILING}). Fetch the page and ask for less, or use a URL that returns only the part you need.`);
  }
  return limit;
}

function resolveTimeout(value) {
  const requested = Math.floor(Number(value));
  if (!Number.isFinite(requested) || requested <= 0) return DEFAULT_TIMEOUT_MS;
  return Math.min(MAX_TIMEOUT_MS, Math.max(MIN_TIMEOUT_MS, requested));
}

// Anything that is not a public unicast address is refused: the model has no
// business reaching the server's own loopback, its LAN, or cloud metadata.
function isPrivateAddress(address) {
  const value = String(address || '').trim().toLowerCase();
  if (!value) return true;
  if (value === '::1' || value === '::' || value === '0.0.0.0') return true;
  if (value.startsWith('fe80') || value.startsWith('fc') || value.startsWith('fd')) return true;
  if (value.startsWith('::ffff:')) return isPrivateAddress(value.slice('::ffff:'.length));

  const parts = value.split('.');
  if (parts.length !== 4) return false;
  const octets = parts.map((part) => Number(part));
  if (octets.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)) return true;
  const [a, b] = octets;
  if (a === 0 || a === 10 || a === 127) return true;
  if (a === 169 && b === 254) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 168) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 198 && (b === 18 || b === 19)) return true;
  return false;
}

async function assertPublicHost(hostname, lookup) {
  const name = String(hostname || '').replace(/^\[|\]$/g, '');
  if (!name) throw new Error('The URL has no host.');
  if (/^localhost$/i.test(name) || /\.localhost$/i.test(name)) {
    throw new Error(`Refusing to fetch ${name}: it points at the server itself.`);
  }
  if (isPrivateAddress(name)) {
    throw new Error(`Refusing to fetch ${name}: it is a private or loopback address.`);
  }
  let records;
  try {
    records = await lookup(name, { all: true });
  } catch {
    throw new Error(`Could not resolve the host ${name}.`);
  }
  const list = Array.isArray(records) ? records : [records];
  if (!list.length) throw new Error(`Could not resolve the host ${name}.`);
  for (const record of list) {
    if (isPrivateAddress(record && record.address)) {
      throw new Error(`Refusing to fetch ${name}: it resolves to a private address (${record.address}).`);
    }
  }
}

function decodeEntities(text) {
  const named = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', '#39': "'" };
  return text.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (match, body) => {
    const key = body.toLowerCase();
    if (named[key] !== undefined) return named[key];
    if (key.startsWith('#x')) {
      const code = Number.parseInt(key.slice(2), 16);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    if (key.startsWith('#')) {
      const code = Number.parseInt(key.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : match;
    }
    return match;
  });
}

// A rough HTML to text pass. It is not a parser: the goal is text the model
// can read without markup noise, not a faithful rendering, so scripts,
// styles, comments and tags go, block-level tags become line breaks, and the
// leftover whitespace is collapsed.
function htmlToText(html) {
  const stripped = String(html)
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ')
    // A <br> butted against a block boundary adds nothing once the block
    // itself is a line break: drop it, or every such pair becomes a stray
    // blank line.
    .replace(/(<\/(?:p|div|li|tr|h[1-6]|section|article)[^>]*>)\s*<br[^>]*>/gi, '$1')
    .replace(/<br[^>]*>\s*(<(?:p|div|li|tr|h[1-6]|section|article)[^>]*>)/gi, '$1')
    .replace(/<(?:br|\/p|\/div|\/li|\/tr|\/h[1-6]|\/section|\/article)[^>]*>/gi, '\n')
    .replace(/<[^>]*>/g, ' ');
  return decodeEntities(stripped)
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function isTextContentType(contentType) {
  const value = String(contentType || '').toLowerCase();
  if (!value) return false;
  return value.includes('text/')
    || value.includes('json')
    || value.includes('xml')
    || value.includes('javascript')
    || value.includes('x-www-form-urlencoded')
    || value.includes('yaml');
}

function isHtmlContentType(contentType) {
  const value = String(contentType || '').toLowerCase();
  return value.includes('text/html') || value.includes('application/xhtml');
}

// Read at most maxBytes of the body: a page that streams forever must not be
// able to pull unbounded text into the model context.
async function readBodyLimited(response, maxBytes) {
  if (!response.body || typeof response.body.getReader !== 'function') {
    const text = await response.text();
    const buffer = Buffer.from(text, 'utf8');
    return {
      text: buffer.subarray(0, maxBytes).toString('utf8'),
      truncated: buffer.length > maxBytes,
    };
  }
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;
  let truncated = false;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = Buffer.from(value);
      const room = maxBytes - total;
      if (chunk.length >= room) {
        chunks.push(chunk.subarray(0, room));
        total += room;
        truncated = true;
        break;
      }
      chunks.push(chunk);
      total += chunk.length;
    }
  } finally {
    if (truncated && typeof reader.cancel === 'function') {
      try {
        await reader.cancel();
      } catch {
        // The body is already being discarded; nothing to do.
      }
    }
  }
  return { text: Buffer.concat(chunks).toString('utf8'), truncated };
}

async function fetchUrl(args = {}, deps = {}) {
  if (!isWebToolEnabled()) throw new Error('The web tool is disabled on this server.');
  const rawUrl = typeof args.url === 'string' ? args.url.trim() : '';
  if (!rawUrl) throw new Error('url is required.');
  const maxBytes = resolveMaxBytes(args.max_bytes);
  const timeoutMs = resolveTimeout(args.timeout_ms);
  const fetchImpl = deps.fetch || globalThis.fetch;
  const lookup = deps.lookup || dns.promises.lookup;

  let current;
  try {
    current = new URL(rawUrl);
  } catch {
    throw new Error(`Not a valid URL: ${rawUrl}`);
  }
  const startedAt = Date.now();
  let response = null;
  let redirects = 0;

  // Redirects are followed by hand so every hop goes through the same address
  // check; following them inside fetch would let a public URL bounce to
  // localhost after the guard had already passed.
  for (;;) {
    if (current.protocol !== 'http:' && current.protocol !== 'https:') {
      throw new Error(`Only http and https URLs can be fetched, not ${current.protocol.replace(':', '')}.`);
    }
    await assertPublicHost(current.hostname, lookup);

    let hop;
    try {
      hop = await fetchImpl(current.href, {
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
        headers: {
          'User-Agent': 'Initium/1.0 (+web tool)',
          Accept: 'text/html,application/xhtml+xml,application/json;q=0.9,text/plain;q=0.8,*/*;q=0.5',
        },
      });
    } catch (error) {
      if (error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
        throw new Error(`The request timed out after ${timeoutMs} ms.`);
      }
      throw new Error(`The request failed: ${error && error.message ? error.message : 'unknown error'}`);
    }

    if (hop.status >= 300 && hop.status < 400) {
      const location = hop.headers.get('location');
      if (!location) throw new Error(`The server returned a ${hop.status} redirect without a location.`);
      redirects += 1;
      if (redirects > MAX_REDIRECTS) throw new Error(`Too many redirects (more than ${MAX_REDIRECTS}).`);
      current = new URL(location, current);
      continue;
    }
    response = hop;
    break;
  }

  const contentType = response.headers.get('content-type') || '';
  const finalUrl = current.href;
  const base = {
    url: rawUrl,
    finalUrl,
    status: response.status,
    contentType: contentType || null,
    redirects,
  };

  if (isTextContentType(contentType)) {
    const body = await readBodyLimited(response, maxBytes);
    const text = isHtmlContentType(contentType) ? htmlToText(body.text) : body.text;
    const bytes = Buffer.byteLength(text, 'utf8');
    return {
      ...base,
      bytes,
      truncated: body.truncated || bytes > maxBytes,
      title: isHtmlContentType(contentType) ? (extractTitle(body.text) || null) : null,
      content: text,
      ...(body.truncated
        ? { note: `The body was cut at ${maxBytes} bytes. Raise max_bytes (max ${MAX_BYTES_CEILING}) if the rest matters.` }
        : {}),
    };
  }

  // A PDF, image or archive cannot be read as text: say so rather than
  // handing back mojibake the model would try to interpret.
  const declared = response.headers.get('content-length');
  return {
    ...base,
    bytes: declared ? Number(declared) : null,
    truncated: false,
    content: '',
    error: `The response is ${contentType || 'of an unknown type'}, which is not text the tool can read.`,
    durationMs: Date.now() - startedAt,
  };
}

function extractTitle(html) {
  const match = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(String(html));
  return match ? decodeEntities(match[1]).replace(/\s+/g, ' ').trim() : '';
}

const WEB_TOOL_DEFINITION = {
  type: 'function',
  function: {
    name: 'fetch_url',
    description: 'Fetch a web page or API response over http/https and return its text. HTML is reduced to readable text. Use it when the answer depends on something outside this workspace, such as documentation, an RFC or an error message you need to look up. Private and loopback addresses are refused. Pass max_bytes or timeout_ms to control how much comes back and how long it waits.',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'The absolute http or https URL to fetch.' },
        max_bytes: { type: 'integer', description: `Maximum bytes of the response body to read. Defaults to ${DEFAULT_MAX_BYTES}; ceiling ${MAX_BYTES_CEILING}.` },
        timeout_ms: { type: 'integer', description: `Optional timeout in milliseconds (default ${DEFAULT_TIMEOUT_MS}, max ${MAX_TIMEOUT_MS}).` },
      },
      required: ['url'],
    },
  },
};

module.exports = {
  DEFAULT_MAX_BYTES,
  DEFAULT_TIMEOUT_MS,
  MAX_BYTES_CEILING,
  MAX_TIMEOUT_MS,
  WEB_TOOL_DEFINITION,
  fetchUrl,
  htmlToText,
  isPrivateAddress,
  isWebToolEnabled,
};
