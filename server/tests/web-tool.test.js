const test = require('node:test');
const assert = require('node:assert/strict');
const {
  DEFAULT_MAX_BYTES,
  fetchUrl,
  htmlToText,
  isPrivateAddress,
  isWebToolEnabled,
} = require('../services/webTool');

// The address guard is tested directly. Every test that reaches fetchUrl
// passes its own fetch and lookup, so nothing here touches the network.
function fakeFetch(routes) {
  return async (url) => {
    const route = routes[url];
    if (!route) return new Response('not found', { status: 404, headers: { 'Content-Type': 'text/plain' } });
    if (typeof route === 'function') return route(url);
    const body = route.body == null ? '' : route.body;
    return new Response(body, {
      status: route.status || 200,
      headers: { 'Content-Type': route.type || 'text/html', ...(route.headers || {}) },
    });
  };
}

const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];

test('the web tool is enabled outside production and off in production by default', () => {
  const original = {
    nodeEnv: process.env.NODE_ENV,
    enabled: process.env.INITIUM_WEB_TOOL_ENABLED,
  };
  try {
    delete process.env.INITIUM_WEB_TOOL_ENABLED;
    process.env.NODE_ENV = 'production';
    assert.equal(isWebToolEnabled(), false);
    process.env.NODE_ENV = 'development';
    assert.equal(isWebToolEnabled(), true);
    process.env.INITIUM_WEB_TOOL_ENABLED = 'false';
    assert.equal(isWebToolEnabled(), false);
    process.env.INITIUM_WEB_TOOL_ENABLED = 'true';
    process.env.NODE_ENV = 'production';
    assert.equal(isWebToolEnabled(), true);
  } finally {
    if (original.nodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = original.nodeEnv;
    if (original.enabled === undefined) delete process.env.INITIUM_WEB_TOOL_ENABLED;
    else process.env.INITIUM_WEB_TOOL_ENABLED = original.enabled;
  }
});

test('isPrivateAddress covers loopback, LAN, link-local and CGNAT ranges', () => {
  for (const address of ['127.0.0.1', '10.1.2.3', '172.16.0.1', '172.31.255.255', '192.168.1.1', '169.254.169.254', '100.64.0.1', '0.0.0.0', '::1', 'fe80::1', 'fd00::1']) {
    assert.equal(isPrivateAddress(address), true, address);
  }
  for (const address of ['93.184.216.34', '8.8.8.8', '172.32.0.1', '1.1.1.1', '2606:2800:220:1::1']) {
    assert.equal(isPrivateAddress(address), false, address);
  }
});

test('fetchUrl reduces HTML to text and reports the title', async () => {
  process.env.INITIUM_WEB_TOOL_ENABLED = 'true';
  try {
    const result = await fetchUrl({ url: 'https://example.com/page' }, {
      lookup: publicLookup,
      fetch: fakeFetch({
        'https://example.com/page': {
          body: '<html><head><title>Example &amp; Co</title><style>body{}</style></head>'
            + '<body><h1>Heading</h1><p>First   paragraph.</p><script>bad()</script>'
            + '<p>Second &lt;tag&gt; paragraph.</p></body></html>',
        },
      }),
    });
    assert.equal(result.status, 200);
    assert.equal(result.title, 'Example & Co');
    assert.equal(result.truncated, false);
    assert.match(result.content, /Heading/);
    assert.match(result.content, /First paragraph\./);
    assert.match(result.content, /Second <tag> paragraph\./);
    assert.doesNotMatch(result.content, /bad\(\)|<h1>|&amp;/);
  } finally {
    delete process.env.INITIUM_WEB_TOOL_ENABLED;
  }
});

test('fetchUrl keeps JSON as-is and refuses non-text bodies', async () => {
  process.env.INITIUM_WEB_TOOL_ENABLED = 'true';
  try {
    const json = await fetchUrl({ url: 'https://api.example.com/data' }, {
      lookup: publicLookup,
      fetch: fakeFetch({
        'https://api.example.com/data': { body: '{"ok":true}', type: 'application/json' },
        'https://example.com/file.pdf': { body: '%PDF-1.4', type: 'application/pdf' },
      }),
    });
    assert.equal(json.content, '{"ok":true}');

    const pdf = await fetchUrl({ url: 'https://example.com/file.pdf' }, {
      lookup: publicLookup,
      fetch: fakeFetch({ 'https://example.com/file.pdf': { body: '%PDF-1.4', type: 'application/pdf' } }),
    });
    assert.match(pdf.error, /not text/);
    assert.equal(pdf.content, '');
  } finally {
    delete process.env.INITIUM_WEB_TOOL_ENABLED;
  }
});

test('fetchUrl caps the body at max_bytes and says so', async () => {
  process.env.INITIUM_WEB_TOOL_ENABLED = 'true';
  try {
    const body = 'x'.repeat(5000);
    const result = await fetchUrl({ url: 'https://example.com/big', max_bytes: 100 }, {
      lookup: publicLookup,
      fetch: fakeFetch({ 'https://example.com/big': { body, type: 'text/plain' } }),
    });
    assert.equal(result.content.length, 100);
    assert.equal(result.truncated, true);
    assert.match(result.note, /max_bytes/);

    await assert.rejects(
      () => fetchUrl({ url: 'https://example.com/big', max_bytes: 100 * 1024 * 1024 }, { lookup: publicLookup, fetch: fakeFetch({}) }),
      /ceiling/,
    );
  } finally {
    delete process.env.INITIUM_WEB_TOOL_ENABLED;
  }
});

test('fetchUrl follows a public redirect but re-checks every hop', async () => {
  process.env.INITIUM_WEB_TOOL_ENABLED = 'true';
  try {
    const followed = await fetchUrl({ url: 'https://example.com/old' }, {
      lookup: publicLookup,
      fetch: fakeFetch({
        'https://example.com/old': { status: 301, headers: { Location: 'https://example.com/new' } },
        'https://example.com/new': { body: 'arrived', type: 'text/plain' },
      }),
    });
    assert.equal(followed.content, 'arrived');
    assert.equal(followed.redirects, 1);
    assert.equal(followed.finalUrl, 'https://example.com/new');

    // A public URL that redirects to localhost must be refused: the guard has
    // to run on the hop, not only on the address the model supplied.
    let reached = false;
    await assert.rejects(
      () => fetchUrl({ url: 'https://example.com/evil' }, {
        lookup: publicLookup,
        fetch: async (url) => {
          reached = true;
          if (url === 'https://example.com/evil') {
            return new Response('', { status: 302, headers: { Location: 'http://localhost:3000/admin' } });
          }
          return new Response('secret', { status: 200, headers: { 'Content-Type': 'text/plain' } });
        },
      }),
      /points at the server itself/,
    );
    assert.equal(reached, true);
  } finally {
    delete process.env.INITIUM_WEB_TOOL_ENABLED;
  }
});

test('fetchUrl refuses private targets, non-http schemes and disabled servers', async () => {
  process.env.INITIUM_WEB_TOOL_ENABLED = 'true';
  try {
    const options = { lookup: publicLookup, fetch: fakeFetch({}) };
    await assert.rejects(() => fetchUrl({ url: 'http://127.0.0.1:3000/' }, options), /private or loopback/);
    await assert.rejects(() => fetchUrl({ url: 'http://localhost/' }, options), /points at the server itself/);
    await assert.rejects(() => fetchUrl({ url: 'http://[::1]/' }, options), /private or loopback/);
    await assert.rejects(() => fetchUrl({ url: 'file:///C:/Windows/win.ini' }, options), /Only http and https/);
    await assert.rejects(() => fetchUrl({ url: 'not a url' }, options), /Not a valid URL/);
    await assert.rejects(() => fetchUrl({ url: '' }, options), /url is required/);

    // A hostname that resolves to a private address is refused even though
    // the name itself looks public.
    await assert.rejects(
      () => fetchUrl({ url: 'http://internal.example.com/' }, {
        fetch: fakeFetch({}),
        lookup: async () => [{ address: '192.168.0.10', family: 4 }],
      }),
      /resolves to a private address/,
    );
  } finally {
    delete process.env.INITIUM_WEB_TOOL_ENABLED;
  }

  delete process.env.INITIUM_WEB_TOOL_ENABLED;
  process.env.NODE_ENV = 'production';
  try {
    await assert.rejects(
      () => fetchUrl({ url: 'https://example.com/' }, { lookup: publicLookup, fetch: fakeFetch({}) }),
      /disabled on this server/,
    );
  } finally {
    process.env.NODE_ENV = 'test';
  }
});

test('htmlToText keeps block structure and drops markup', () => {
  const text = htmlToText('<div>one</div><div>two</div><p>three <b>bold</b></p><br>four');
  assert.equal(text, 'one\ntwo\nthree bold\nfour');
});

test('the default max_bytes is the documented 200000', () => {
  assert.equal(DEFAULT_MAX_BYTES, 200000);
});
