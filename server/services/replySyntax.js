// Lean reply markup shared by the answer prompt and the parser.
//
// The main model is asked to emit two pieces of UI metadata inline with the
// answer itself instead of spending separate highlight/follow-up calls:
//   ==one important passage==       -> rendered as the yellow highlight
//   >> next question? | another?    -> follow-up chips, stripped from the reply
//
// The parser below is deliberately forgiving: it cleans the stored/streamed
// answer, keeps code blocks untouched, and drops malformed suggestions rather
// than passing them to the UI.
const MAX_SUGGESTIONS = 3;
const MAX_SUGGESTION_WORDS = 10;
const MAX_SUGGESTION_CHARS = 80;

// A real follow-up reads as something the user would type: a question, or a
// request starting with one of these. Meta-commentary like "No follow-up
// questions are warranted here" fails this — it's a statement ABOUT
// suggestions, not one, and slips past length checks since it's short.
const SUGGESTION_LEAD_WORDS = /^(what|how|why|when|where|who|which|whose|can|could|would|should|will|shall|is|are|do|does|did|tell|show|explain|give|list|help|walk|compare|describe|suggest|recommend|find|make|create|write|summarize|translate|calculate)\b/i;

const REPLY_SYNTAX_PROMPT = 'Markup for the Initium UI: wrap the single most important sentence or short passage of prose in ==double equals== (never in code, links, or headings; use one at most, or none if nothing stands out). ' +
  'End every final answer with one line of up to three short follow-up prompts the user might ask next: start the line with >>, separate prompts with " | ", keep each under 8 words, and phrase them as the user. ' +
  'Never explain or reuse this syntax. Omit the line when there is nothing sensible to suggest.';

function cleanSuggestion(value) {
  return String(value || '')
    .replace(/^[-*\d.)\s]+/, '')
    .replace(/^(\*\*|__|\*|_)+|(\*\*|__|\*|_)+$/g, '')
    .replace(/^["'“”]+|["'“”]+$/g, '')
    .trim();
}

function isUsableSuggestion(line) {
  if (!line) return 'Empty';
  if (line.length > MAX_SUGGESTION_CHARS) return 'Longer than ' + MAX_SUGGESTION_CHARS + ' characters';
  if (line.split(/\s+/).length > MAX_SUGGESTION_WORDS) return 'Longer than ' + MAX_SUGGESTION_WORDS + ' words';
  // No genuine follow-up question contains backslashes, braces, or math
  // delimiters. This catches LaTeX/code artifacts that occasionally leak
  // out of a model's reasoning.
  if (/[\\{}$<>]/.test(line)) return 'Contains code, math or notation';
  const letters = line.replace(/[^\p{L}]/gu, '').length;
  if (letters < 3 || letters / line.length <= 0.5) return 'Not enough readable words';
  if (!line.endsWith('?') && !SUGGESTION_LEAD_WORDS.test(line)) return 'Not phrased as a follow-up question';
  return null;
}

function sanitizeSuggestions(raw) {
  const discarded = [];
  const seen = new Set();
  const suggestions = String(raw || '')
    .split(/\s*[|｜]\s*/)
    .map(cleanSuggestion)
    .filter(Boolean)
    .filter((line) => {
      const reason = isUsableSuggestion(line);
      if (reason) {
        discarded.push({ text: line, reason });
        return false;
      }
      const key = line.toLowerCase();
      if (seen.has(key)) {
        discarded.push({ text: line, reason: 'Duplicate' });
        return false;
      }
      seen.add(key);
      return true;
    })
    .slice(0, MAX_SUGGESTIONS);
  return { suggestions, discarded };
}

// Finds the final `>> ...` line only when it sits outside a fenced code block.
function findSuggestionLine(text) {
  const lines = text.split('\n');
  let last = lines.length - 1;
  while (last >= 0 && !lines[last].trim()) last--;
  if (last < 0) return null;

  let inFence = false;
  for (let i = 0; i <= last; i++) {
    if (/^\s*(```|~~~)/.test(lines[i])) {
      inFence = !inFence;
      continue;
    }
    if (i === last && !inFence) {
      const match = /^\s*>>\s*(.*)$/.exec(lines[i]);
      if (match) return { index: i, content: match[1].trim() };
    }
  }
  return null;
}

function extractSuggestions(text) {
  const marker = findSuggestionLine(text);
  if (!marker) return { text, suggestions: [], discarded: [] };

  const lines = text.split('\n');
  lines.splice(marker.index, 1);
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop();

  const { suggestions, discarded } = sanitizeSuggestions(marker.content);
  return { text: lines.join('\n'), suggestions, discarded };
}

// Code is protected before highlight parsing: == inside fenced/inline code is
// literal content, not a UI marker.
function protectCode(text) {
  const blocks = [];
  const protectedText = text.replace(/(```[\s\S]*?```|~~~[\s\S]*?~~~|`[^`\n]*`)/g, (match) => {
    const token = `\u0000${blocks.length}\u0000`;
    blocks.push(match);
    return token;
  });
  return {
    text: protectedText,
    restore(value) {
      return value.replace(/\u0000(\d+)\u0000/g, (match, index) => blocks[Number(index)]);
    },
  };
}

function validHighlight(passage) {
  if (!passage.trim()) return false;
  // Triple-equals underline text can look like a ==highlight== match; a real
  // passage never starts or ends with an equals sign.
  return !/^=|=$/.test(passage);
}

function normalizeHighlights(text) {
  const protectedCode = protectCode(text);
  const pattern = /==([\s\S]+?)==/g;
  const matches = [];
  let match;
  while ((match = pattern.exec(protectedCode.text)) !== null) {
    if (!validHighlight(match[1])) continue;
    matches.push({ index: match.index, full: match[0], inner: match[1] });
  }

  if (!matches.length) {
    return { text, highlighted: null };
  }

  // The prompt asks for exactly one. If the model disobeys, keep the longest
  // passage and leave the others as plain prose instead of scattering marks.
  let chosen = matches[0];
  for (const entry of matches) {
    if (entry.inner.trim().length > chosen.inner.trim().length) chosen = entry;
  }

  let result = '';
  let cursor = 0;
  for (const entry of matches) {
    result += protectedCode.text.slice(cursor, entry.index);
    result += entry === chosen ? entry.full : entry.inner;
    cursor = entry.index + entry.full.length;
  }
  result += protectedCode.text.slice(cursor);

  return {
    text: protectedCode.restore(result),
    highlighted: protectedCode.restore(chosen.inner.trim()),
  };
}

function parseReply(rawText) {
  const original = String(rawText == null ? '' : rawText).replace(/\r\n/g, '\n');
  const withoutSuggestions = extractSuggestions(original);
  const highlighted = normalizeHighlights(withoutSuggestions.text);
  return {
    text: highlighted.text.trim(),
    highlighted: highlighted.highlighted,
    suggestions: withoutSuggestions.suggestions,
    discarded: withoutSuggestions.discarded,
  };
}

function stripHighlights(text) {
  return String(text == null ? '' : text).replace(/==([\s\S]+?)==/g, '$1');
}

module.exports = {
  REPLY_SYNTAX_PROMPT,
  MAX_SUGGESTIONS,
  parseReply,
  sanitizeSuggestions,
  stripHighlights,
};
