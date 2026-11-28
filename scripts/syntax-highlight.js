/* Syntax highlighting for the chat renderer.
 *
 * A reply is markdown, and markdown carries code: inline `spans` and fenced
 * blocks. Both are coloured here, and neither has to be told what language it
 * is - the language is DETECTED from the code itself, so a fenced block with
 * no info string still gets coloured, and an inline `width: 24px; height:
 * 24px;` is recognised as CSS instead of staying flat grey text.
 *
 * Two pieces:
 *
 *   1. A small lexer per language. Each language is an ordered list of rules
 *      tried at every position; the first rule that matches wins. Tokens come
 *      out as <span class="hl-...">, so the COLOURS live in CSS next to the
 *      rest of the theme - the highlighter never invents a colour.
 *
 *   2. A detector. Every language carries a set of weighted fingerprints
 *      ("this looks like Python") and the best-scoring language wins - but
 *      only if it is clearly ahead of the runner-up. Anything ambiguous is
 *      left as plain text, because wrong colours read as broken code, while
 *      no colours just read as plain code.
 *
 * Dependency-free on purpose: it is served from /scripts like every other
 * script on the site, and it runs the same in a browser and under Node.
 */
(function (global) {
  'use strict';

  /* ---------- text helpers ----------
     The chat renderer escapes the whole reply BEFORE it parses markdown, so
     by the time a piece of code reaches the highlighter it is entity
     encoded. It is decoded here, tokenised, and every token is escaped again
     on the way out - the round trip is symmetric, so the code still cannot
     inject a tag. */
  function decodeEntities(text) {
    return String(text)
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&amp;/g, '&');
  }

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /* ---------- rule helpers ---------- */
  var NUMBER = '0[xX][0-9a-fA-F_]+|0[bB][01_]+|\\d[\\d_]*(?:\\.\\d+)?(?:[eE][+-]?\\d+)?';

  function rule(type, source, flags) {
    return { type: type, re: new RegExp(source, (flags || '') + 'y') };
  }

  // A rule that emits more than one token (a key and its colon, say).
  function split(type, source, flags, parts) {
    var r = rule(type, source, flags);
    r.parts = parts;
    return r;
  }

  function guard(r, test) {
    r.guard = test;
    return r;
  }

  // "https://example.com" is not a comment: a "//" that follows a ":" is the
  // tail of a scheme, not the start of a line comment.
  function notUrl(code, index) {
    return code.charAt(index - 1) !== ':';
  }

  /* ---------- CSS context ----------
     CSS has two jobs that look identical on the page: a property and a
     value ("color: red") and a selector with a pseudo class ("a:hover").
     The shape is the same, so the only thing that tells them apart is
     where they sit in the block. */
  function opensStatement(code, index) {
    var i = index - 1;
    while (i >= 0 && (code.charAt(i) === ' ' || code.charAt(i) === '\t')) i--;
    if (i < 0) return true;
    var prev = code.charAt(i);
    return prev === '{' || prev === ';' || prev === '\n' || prev === ',' || prev === '>';
  }

  // A property is a word that OPENS a statement and whose value runs to
  // the end of that statement. "color: red;" is one; "a:hover {" is not,
  // because its value never ends before the block opens.
  function isDeclaration(code, index, match) {
    if (!opensStatement(code, index)) return false;
    var stop = index + match[0].length;
    while (stop < code.length) {
      var ch = code.charAt(stop);
      if (ch === ';' || ch === '\n') return true;
      if (ch === '{' || ch === '}') return false;
      stop++;
    }
    return true;
  }

  // A "." or a "#" only opens a selector when it does not follow a word:
  // "1.5rem" is a number and "img.png" is a file name.
  function isSelectorMark(code, index) {
    var prev = code.charAt(index - 1);
    if (!prev) return true;
    return !/[A-Za-z0-9_%)\]]/.test(prev);
  }

  // A "/" only opens a regular expression where an expression can start:
  // after an operator or an opening bracket, or after a keyword that hands
  // one back. Anywhere else it is a division sign.
  function canStartRegex(code, index) {
    var i = index - 1;
    while (i >= 0 && /\s/.test(code.charAt(i))) i--;
    if (i < 0) return true;
    var prev = code.charAt(i);
    // "++" and "--" finish an expression, so what follows is not one.
    if ((prev === '+' || prev === '-') && code.charAt(i - 1) === prev) return false;
    if ('(,=:[!&|?{};+-*%<>~^'.indexOf(prev) !== -1) return true;
    var word = /([A-Za-z_$][\w$]*)$/.exec(code.slice(0, i + 1));
    if (word && /^(return|typeof|case|in|of|new|delete|void|do|else|yield|await|instanceof)$/.test(word[1])) return true;
    return false;
  }

  /* ---------- the lexers ----------
     Rules are tried in order, so the specific ones come first: a comment
     before an operator, a string before a bare word, a keyword before an
     identifier. */
  var JS_KEYWORDS = [
    'as', 'async', 'await', 'break', 'case', 'catch', 'class', 'const', 'continue',
    'debugger', 'default', 'delete', 'do', 'else', 'export', 'extends', 'finally',
    'for', 'from', 'function', 'get', 'if', 'import', 'in', 'instanceof', 'let',
    'new', 'of', 'return', 'set', 'static', 'super', 'switch', 'this', 'throw',
    'try', 'typeof', 'var', 'void', 'while', 'with', 'yield'
  ];

  var TS_KEYWORDS = [
    'abstract', 'declare', 'enum', 'implements', 'infer', 'interface', 'is',
    'keyof', 'namespace', 'private', 'protected', 'public', 'readonly', 'satisfies',
    'type'
  ];

  function jsRules(typescript) {
    var keywords = JS_KEYWORDS.slice();
    if (typescript) keywords = keywords.concat(TS_KEYWORDS);
    return [
      rule('comment', '/\\*[\\s\\S]*?\\*/'),
      guard(rule('comment', '//[^\\n]*'), notUrl),
      rule('string', '"(?:[^"\\\\\\n]|\\\\.)*"'),
      rule('string', "'(?:[^'\\\\\\n]|\\\\.)*'"),
      rule('string', '`(?:[^`\\\\]|\\\\.)*`'),
      // A regular expression literal, but only where one can start - "a / b"
      // is a division and stays one.
      guard(rule('string', '/(?![*/])(?:\\\\.|[^/\\\\\\n])+/[gimsuyd]*'), canStartRegex),
      rule('number', '\\b(?:' + NUMBER + ')\\b'),
      rule('keyword', '\\b(?:' + keywords.join('|') + ')\\b'),
      rule('literal', '\\b(?:true|false|null|undefined|NaN|Infinity)\\b'),
      rule('function', '[A-Za-z_$][\\w$]*(?=\\s*\\()'),
      rule('type', '\\b[A-Z][A-Za-z0-9_$]*\\b'),
      rule('operator', '=>|===|!==|\\?\\?|\\.\\.\\.|[+\\-*/%=<>!&|^~?:]+'),
      rule('punctuation', '[{}()\\[\\];,.]')
    ];
  }

  var RULES = {
    javascript: jsRules(false),
    typescript: jsRules(true),
    json: [
      rule('attr', '"(?:[^"\\\\]|\\\\.)*"(?=\\s*:)'),
      rule('string', '"(?:[^"\\\\]|\\\\.)*"'),
      rule('number', '-?\\b(?:' + NUMBER + ')\\b'),
      rule('literal', '\\b(?:true|false|null)\\b'),
      rule('punctuation', '[{}\\[\\],:]')
    ],
    css: [
      rule('comment', '/\\*[\\s\\S]*?\\*/'),
      rule('string', '"(?:[^"\\\\\\n]|\\\\.)*"'),
      rule('string', "'(?:[^'\\\\\\n]|\\\\.)*'"),
      rule('keyword', '@[\\w-]+'),
      rule('variable', '--[\\w-]+'),
      rule('variable', '\\$[\\w-]+'),
      // A hex colour comes before the selector rule, so "#FF5A1F" is a
      // colour and not an id selector.
      rule('number', '#[0-9a-fA-F]{3,8}(?![a-zA-Z0-9_-])'),
      // A class or an id: .icon, #main.
      guard(split('selector', '([.#])([A-Za-z_-][\\w-]*)', null, [
        { type: 'plain', group: 1 }, { type: 'selector', group: 2 }
      ]), isSelectorMark),
      // A pseudo class or a pseudo element: :hover, ::before.
      rule('keyword', '::?[a-zA-Z-]+'),
      // A property. It has to open a statement and its value has to run to
      // the end of that statement, which is what keeps "color: red" a
      // property and "a:hover" a selector.
      guard(split('attr', '([-\\w]+)([ \\t]*)(:)', null, [
        { type: 'attr', group: 1 }, { type: 'plain', group: 2 }, { type: 'punctuation', group: 3 }
      ]), isDeclaration),
      // A value keyword: red, center, solid.
      rule('literal', '\\b(?:none|auto|inherit|initial|unset|revert|flex|grid|inline|inline-block|inline-flex|block|absolute|relative|fixed|sticky|static|hidden|visible|bold|normal|italic|solid|dashed|dotted|center|left|right|top|bottom|middle|pointer|default|currentColor|transparent|white|black|red|green|blue|gray|grey|orange|yellow|purple|serif|sans-serif|monospace|odd|even)\\b'),
      // An element selector: a, div > span.
      guard(rule('tag', '[A-Za-z][\\w-]*(?=\\s*[:.#\\[>,{])'), opensStatement),
      // The nth-child count: 2n, 2n+1, -n+3.
      rule('number', '-?\\d+n(?:[+-]\\d+)?\\b'),
      // A number, with its unit. The unit is part of the token: "50%" is
      // one value, not a number and a stray sign.
      rule('number', '\\b(?:' + NUMBER + ')(?:px|em|rem|%|vh|vw|vmin|vmax|s|ms|deg|fr|ch|ex|pt)?(?![a-zA-Z0-9_])'),
      rule('keyword', '!important'),
      rule('function', '[-\\w]+(?=\\()'),
      rule('operator', '[~^$*|]'),
      rule('punctuation', '[{}()\\[\\];,]')
    ],
    html: [
      rule('comment', '<!--[\\s\\S]*?-->'),
      rule('meta', '<!DOCTYPE[^>]*>', 'i'),
      rule('tag', '</?[a-zA-Z][\\w:-]*'),
      rule('attr', '[a-zA-Z_:][\\w:.-]*(?=\\s*=)'),
      rule('string', '"[^"]*"'),
      rule('string', "'[^']*'"),
      rule('literal', '&[#\\w]+;'),
      rule('punctuation', '[<>]')
    ],
    python: [
      rule('comment', '#[^\\n]*'),
      rule('string', '[rRbBuUfF]{0,2}(?:"""[\\s\\S]*?"""|\'\'\'[\\s\\S]*?\'\'\'|"(?:[^"\\\\\\n]|\\\\.)*"|\'(?:[^\'\\\\\\n]|\\\\.)*\')'),
      rule('meta', '@[\\w.]+'),
      // A type hint: "a: int", "-> str".
      split('type', '(:|->)([ \\t]*)(int|str|float|bool|bytes|list|dict|set|tuple|Any|Optional|Union|List|Dict|Tuple|Set)\\b', null, [
        { type: 'punctuation', group: 1 }, { type: 'plain', group: 2 }, { type: 'type', group: 3 }
      ]),
      rule('keyword', '\\b(?:def|class|return|if|elif|else|for|while|break|continue|pass|import|from|as|with|try|except|finally|raise|yield|global|nonlocal|lambda|assert|del|async|await|in|not|and|or|is|match|case)\\b'),
      rule('literal', '\\b(?:True|False|None|self|cls|NotImplemented|Ellipsis)\\b'),
      rule('number', '\\b(?:' + NUMBER + ')\\b'),
      rule('function', '[A-Za-z_]\\w*(?=\\s*\\()'),
      rule('type', '\\b[A-Z][A-Za-z0-9_]*\\b'),
      rule('operator', '[+\\-*/%=<>!&|^~]+'),
      rule('punctuation', '[{}()\\[\\];,.]')
    ],
    shell: [
      rule('comment', '#[^\\n]*'),
      rule('string', '"(?:[^"\\\\]|\\\\.)*"'),
      rule('string', "'[^']*'"),
      rule('variable', '\\$(?:\\{[^}]*\\}|[A-Za-z_]\\w*|[@*?#!$0-9-])'),
      rule('keyword', '\\b(?:if|then|else|elif|fi|for|while|until|do|done|case|esac|function|in|select|return|export|local|readonly|declare|source|eval|exec|trap|shift|unset|set|exit)\\b'),
      // The first word of a line is the command being run.
      split('function', '^([ \\t]*)([a-z][\\w.\\/-]*)', 'm', [
        { type: 'plain', group: 1 }, { type: 'function', group: 2 }
      ]),
      rule('operator', '&&|\\|\\||>>|[<>|&]'),
      rule('number', '\\b(?:' + NUMBER + ')\\b'),
      rule('punctuation', '[{}()\\[\\];,]')
    ],
    sql: [
      rule('comment', '--[^\\n]*'),
      rule('comment', '/\\*[\\s\\S]*?\\*/'),
      rule('string', "'(?:[^'\\\\]|\\\\)*'"),
      rule('literal', '\\b(?:TRUE|FALSE|NULL)\\b', 'i'),
      rule('keyword', '\\b(?:SELECT|FROM|WHERE|INSERT|INTO|VALUES|UPDATE|SET|DELETE|CREATE|ALTER|DROP|TRUNCATE|TABLE|VIEW|INDEX|DATABASE|SCHEMA|JOIN|LEFT|RIGHT|INNER|OUTER|CROSS|FULL|ON|USING|GROUP|BY|ORDER|HAVING|LIMIT|OFFSET|UNION|ALL|DISTINCT|AS|AND|OR|NOT|IS|IN|BETWEEN|LIKE|ILIKE|EXISTS|CASE|WHEN|THEN|ELSE|END|PRIMARY|KEY|FOREIGN|REFERENCES|DEFAULT|CONSTRAINT|UNIQUE|CHECK|AUTO_INCREMENT|SERIAL|BEGIN|COMMIT|ROLLBACK|TRANSACTION|GRANT|REVOKE|EXPLAIN|WITH|RETURNING|IF|CASCADE)\\b', 'i'),
      rule('function', '\\b(?:COUNT|SUM|AVG|MIN|MAX|COALESCE|CONCAT|SUBSTRING|CAST|NOW|CURRENT_TIMESTAMP|CURRENT_DATE|ROUND|UPPER|LOWER|TRIM|LENGTH|GREATEST|LEAST)\\s*\\(', 'i'),
      rule('number', '\\b(?:' + NUMBER + ')\\b'),
      rule('operator', '[+\\-*/%=<>!]'),
      rule('punctuation', '[(),;.]')
    ],
    yaml: [
      rule('comment', '#[^\\n]*'),
      split('attr', '^([ \\t]*(?:-[ \\t]+)?)(["\']?[\\w.\\-/ ]+["\']?)([ \\t]*)(:)', 'm', [
        { type: 'plain', group: 1 }, { type: 'attr', group: 2 },
        { type: 'plain', group: 3 }, { type: 'punctuation', group: 4 }
      ]),
      rule('string', '"(?:[^"\\\\]|\\\\.)*"'),
      rule('string', "'[^']*'"),
      rule('variable', '[&*][\\w-]+'),
      rule('literal', '\\b(?:true|false|null|yes|no|on|off)\\b', 'i'),
      rule('number', '-?\\b(?:' + NUMBER + ')\\b'),
      rule('punctuation', '[\\[\\]{},]')
    ],
    go: [
      rule('comment', '/\\*[\\s\\S]*?\\*/'),
      guard(rule('comment', '//[^\\n]*'), notUrl),
      rule('string', '"(?:[^"\\\\\\n]|\\\\.)*"'),
      rule('string', '`[^`]*`'),
      rule('keyword', '\\b(?:package|import|func|return|var|const|type|struct|interface|map|chan|go|defer|if|else|for|range|switch|case|break|continue|select|fallthrough|goto)\\b'),
      rule('literal', '\\b(?:true|false|nil|iota)\\b'),
      rule('type', '\\b(?:bool|byte|rune|string|error|int|int8|int16|int32|int64|uint|uint8|uint16|uint32|uint64|uintptr|float32|float64|complex64|complex128|any)\\b'),
      rule('number', '\\b(?:' + NUMBER + ')\\b'),
      rule('function', '[A-Za-z_]\\w*(?=\\s*\\()'),
      rule('operator', ':=|\\.\\.\\.|[+\\-*/%=<>!&|^~]+'),
      rule('punctuation', '[{}()\\[\\];,.]')
    ],
    rust: [
      rule('comment', '/\\*[\\s\\S]*?\\*/'),
      guard(rule('comment', '//[^\\n]*'), notUrl),
      rule('string', '"(?:[^"\\\\\\n]|\\\\.)*"'),
      rule('string', "'(?:[^'\\\\]|\\\\.)'"),
      rule('keyword', '\\b(?:fn|let|mut|impl|struct|enum|trait|mod|pub|use|where|match|loop|while|for|in|if|else|return|break|continue|as|ref|move|dyn|crate|super|self|Self|unsafe|async|await|static|const|type|extern)\\b'),
      rule('literal', '\\b(?:true|false|None|Some|Ok|Err)\\b'),
      rule('function', '[A-Za-z_]\\w*!'),
      rule('type', '\\b(?:Option|Result|Vec|String|Box|Rc|Arc|HashMap|HashSet|i32|i64|u32|u64|f32|f64|usize|isize|bool|char|str)\\b'),
      rule('number', '\\b(?:' + NUMBER + ')\\b'),
      rule('operator', '->|=>|::|\\.\\.|[+\\-*/%=<>!&|^~]+'),
      rule('punctuation', '[{}()\\[\\];,.]')
    ],
    java: [
      rule('comment', '/\\*[\\s\\S]*?\\*/'),
      guard(rule('comment', '//[^\\n]*'), notUrl),
      rule('string', '"(?:[^"\\\\\\n]|\\\\.)*"'),
      rule('string', "'(?:[^'\\\\]|\\\\.)'"),
      rule('meta', '@[A-Za-z_]\\w*'),
      rule('keyword', '\\b(?:public|private|protected|class|interface|enum|record|extends|implements|static|final|abstract|void|new|return|if|else|for|while|do|switch|case|break|continue|try|catch|finally|throw|throws|import|package|this|super|instanceof|volatile|transient|synchronized|native)\\b'),
      rule('literal', '\\b(?:true|false|null)\\b'),
      rule('number', '\\b(?:' + NUMBER + ')\\b'),
      rule('function', '[A-Za-z_]\\w*(?=\\s*\\()'),
      rule('type', '\\b[A-Z][A-Za-z0-9_]*\\b'),
      rule('operator', '->|::|\\+\\+|--|&&|\\|\\||[+\\-*/%=<>!&|^~]+'),
      rule('punctuation', '[{}()\\[\\];,.]')
    ],
    c: [
      split('meta', '^([ \\t]*)(#[ \\t]*\\w+)', 'm', [
        { type: 'plain', group: 1 }, { type: 'meta', group: 2 }
      ]),
      rule('comment', '/\\*[\\s\\S]*?\\*/'),
      guard(rule('comment', '//[^\\n]*'), notUrl),
      rule('string', '"(?:[^"\\\\\\n]|\\\\.)*"'),
      rule('string', "'(?:[^'\\\\]|\\\\.)'"),
      rule('keyword', '\\b(?:int|char|long|short|float|double|void|unsigned|signed|const|static|struct|union|enum|typedef|sizeof|return|if|else|for|while|do|switch|case|break|continue|class|public|private|protected|virtual|template|namespace|using|inline|extern|new|delete|bool|auto|goto|register|volatile)\\b'),
      rule('literal', '\\b(?:true|false|NULL|nullptr)\\b'),
      rule('number', '\\b(?:' + NUMBER + ')\\b'),
      rule('function', '[A-Za-z_]\\w*(?=\\s*\\()'),
      rule('type', '\\b[A-Z][A-Za-z0-9_]*\\b'),
      rule('operator', '->|\\+\\+|--|<<|>>|&&|\\|\\||[+\\-*/%=<>!&|^~]+'),
      rule('punctuation', '[{}()\\[\\];,.]')
    ],
    php: [
      rule('meta', '<\\?php|\\?>'),
      rule('comment', '/\\*[\\s\\S]*?\\*/'),
      guard(rule('comment', '//[^\\n]*'), notUrl),
      rule('comment', '#[^\\n]*'),
      rule('string', '"(?:[^"\\\\\\n]|\\\\.)*"'),
      rule('string', "'(?:[^'\\\\\\n]|\\\\.)*'"),
      rule('variable', '\\$\\w+'),
      rule('keyword', '\\b(?:function|return|if|else|elseif|foreach|for|while|do|switch|case|break|continue|class|new|echo|print|require|require_once|include|include_once|public|private|protected|static|const|abstract|final|try|catch|finally|throw|use|namespace|extends|implements|instanceof|array|as|match|fn)\\b'),
      rule('literal', '\\b(?:true|false|null)\\b'),
      rule('number', '\\b(?:' + NUMBER + ')\\b'),
      rule('function', '[A-Za-z_]\\w*(?=\\s*\\()'),
      rule('type', '\\b[A-Z][A-Za-z0-9_]*\\b'),
      rule('operator', '->|=>|\\?\\?|::|[+\\-*/%=<>!&|^~.]+'),
      rule('punctuation', '[{}()\\[\\];,]')
    ],
    ruby: [
      rule('comment', '#[^\\n]*'),
      rule('string', '"(?:[^"\\\\\\n]|\\\\.)*"'),
      rule('string', "'(?:[^'\\\\\\n]|\\\\.)*'"),
      rule('variable', '@@?\\w+'),
      rule('literal', ':[A-Za-z_]\\w*[?!]?'),
      rule('keyword', '\\b(?:def|end|class|module|do|if|elsif|else|unless|while|until|for|in|return|yield|begin|rescue|ensure|raise|require|require_relative|attr_accessor|attr_reader|attr_writer|puts|print|lambda|proc|self|nil|true|false|case|when|then|next|break|redo|retry|super|alias|undef)\\b'),
      rule('number', '\\b(?:' + NUMBER + ')\\b'),
      rule('function', '[A-Za-z_]\\w*[!?]?(?=\\s*\\()'),
      rule('operator', '=>|<=>|&&|\\|\\||[+\\-*/%<>=!]+'),
      rule('punctuation', '[{}()\\[\\];,]')
    ],
    csharp: [
      rule('comment', '/\\*[\\s\\S]*?\\*/'),
      guard(rule('comment', '//[^\\n]*'), notUrl),
      rule('string', '@"(?:[^"]|"")*"'),
      rule('string', '"(?:[^"\\\\\\n]|\\\\.)*"'),
      rule('string', "'(?:[^'\\\\]|\\\\.)'"),
      rule('keyword', '\\b(?:using|namespace|public|private|protected|internal|static|readonly|const|sealed|abstract|virtual|override|partial|class|struct|interface|enum|record|void|var|new|return|if|else|for|foreach|while|do|switch|case|break|continue|try|catch|finally|throw|await|async|yield|this|base|is|as|where|get|set|operator|implicit|explicit)\\b'),
      rule('literal', '\\b(?:true|false|null)\\b'),
      rule('number', '\\b(?:' + NUMBER + ')\\b'),
      rule('function', '[A-Za-z_]\\w*(?=\\s*\\()'),
      rule('type', '\\b[A-Z][A-Za-z0-9_]*\\b'),
      rule('operator', '=>|\\?\\?|::|\\+\\+|--|&&|\\|\\||[+\\-*/%=<>!&|^~]+'),
      rule('punctuation', '[{}()\\[\\];,.]')
    ],
    diff: [
      rule('meta', '^(?:---|\\+\\+\\+)[ \\t].*$', 'm'),
      rule('keyword', '^@@[^\\n]*@@[^\\n]*$', 'm'),
      rule('added', '^\\+[^\\n]*$', 'm'),
      rule('removed', '^-[^\\n]*$', 'm')
    ],
    markdown: [
      rule('meta', '^```[^\\n]*$', 'm'),
      rule('keyword', '^#{1,6}[ \\t]+\\S.*$', 'm'),
      rule('string', '`[^`\\n]+`'),
      rule('keyword', '\\*\\*[^*\\n]+\\*\\*'),
      rule('literal', '(?:^|[^*\\w])[*_][^*_\\n]+[*_](?:[^*\\w]|$)'),
      rule('literal', '\\[[^\\]\\n]+\\]\\([^)\\n]*\\)'),
      rule('punctuation', '^[ \\t]*(?:[-*+]|\\d+\\.)[ \\t]', 'm')
    ],
    text: []
  };

  /* ---------- the detector ----------
     Each fingerprint carries a weight and a cap (how many matches of that
     one pattern are worth counting). A short snippet should not be able to
     win by accident, so the counts are capped and the winner has to be
     clearly ahead of the runner-up. */
  // The CSS properties are listed by FAMILY, not one by one: "transform"
     // covers "transform-origin" and "transform-style", "border" covers
     // "border-bottom-left-radius". Writing every property down would be a
     // list nobody keeps up to date; the family is what the detector
     // actually needs to know.
  var CSS_PROPERTY_RE = new RegExp(
    '(?:^|[;{\\s])(?:-{0,2}(?:' + [
      'accent-color', 'align-content', 'align-items', 'align-self', 'animation', 'appearance',
      'backdrop-filter', 'background', 'border', 'bottom', 'box-shadow', 'box-sizing',
      'caret-color', 'clear', 'clip-path', 'color', 'column', 'cursor', 'fill', 'filter',
      'flex', 'float', 'font', 'gap', 'grid', 'height', 'inset', 'justify-content',
      'left', 'letter-spacing', 'line-height', 'list-style', 'margin', 'mask', 'max-height',
      'max-width', 'min-height', 'min-width', 'object-fit', 'object-position', 'opacity',
      'outline', 'overflow', 'overscroll-behavior', 'padding', 'place-content',
      'place-items', 'pointer-events', 'position', 'right', 'rotate', 'scale',
      'scroll-behavior', 'scroll-margin', 'scroll-padding', 'stroke', 'text-align',
      'text-decoration', 'text-overflow', 'text-transform', 'top', 'transform',
      'transition', 'translate', 'user-select', 'vertical-align', 'visibility',
      'white-space', 'width', 'word-break', 'word-spacing', 'will-change', 'z-index'
    ].join('|') + '))(?:-[a-z]+)*\\s*:', 'gm');

  var FEATURES = {
    javascript: [
      { re: /\b(?:const|let|var)\s+[A-Za-z_$]/g, w: 3, cap: 2 },
      { re: /=>|===|!==|\?\?|\.\.\./g, w: 2, cap: 2 },
      { re: /\bfunction\s*[A-Za-z_$]*\s*\(/g, w: 3, cap: 2 },
      { re: /\bconsole\.(?:log|error|warn|info)\b/g, w: 4, cap: 2 },
      { re: /\brequire\s*\(\s*['"]/g, w: 3, cap: 2 },
      { re: /\bimport\s+[^;\n]*\bfrom\b/g, w: 4, cap: 2 },
      { re: /\bexport\s+(?:default|const|function|\{)/g, w: 3, cap: 2 },
      { re: /\b(?:if|for|while|switch)\s*\(/g, w: 1, cap: 3 },
      { re: /\b(?:async|await|Promise|class|extends|typeof|instanceof)\b/g, w: 1, cap: 3 },
      { re: /\b(?:null|undefined|true|false)\b/g, w: 1, cap: 3 }
    ],
    typescript: [
      { re: /\binterface\s+\w+/g, w: 5, cap: 2 },
      { re: /\btype\s+\w+\s*=/g, w: 5, cap: 2 },
      { re: /:\s*(?:string|number|boolean|any|void|unknown|never|bigint)\b/g, w: 4, cap: 2 },
      { re: /\benum\s+\w+/g, w: 4, cap: 2 },
      { re: /\b(?:public|private|protected|readonly|implements|namespace|declare|abstract)\b/g, w: 3, cap: 2 },
      { re: /\bas\s+(?:const|string|number|[A-Z]\w*)/g, w: 3, cap: 2 },
      { re: /\b(?:string|number|boolean)\s*\[/g, w: 3, cap: 2 }
    ],
    css: [
      // A declaration with its semicolon: "width: 24px;".
      { re: /[-\w]+\s*:\s*[^;{}\n]*;/g, w: 4, cap: 3 },
      // A declaration whose value carries a unit: "width: 24px".
      { re: /[-\w]+\s*:\s*[^;{}\n]*\b\d+(?:px|em|rem|%|vh|vw|vmin|vmax|fr|ch|ex|pt|ms|deg)(?![a-zA-Z0-9_])/g, w: 4, cap: 2 },
      // A declaration whose value is a colour or a custom property.
      { re: /[-\w]+\s*:\s*(?:#[0-9a-fA-F]{3,8}\b|var\(--|rgba?\(|hsla?\()/g, w: 4, cap: 2 },
      // A selector and its block.
      { re: /^\s*[.#&][\w-]+[^{}\n]*\{/gm, w: 4, cap: 2 },
      { re: /@media|@keyframes|@import|@font-face|@supports|@charset/g, w: 4, cap: 2 },
      { re: /!important/g, w: 4, cap: 2 },
      // A known CSS property, by family: "transform-origin:" counts.
      { re: CSS_PROPERTY_RE, w: 4, cap: 3 },
      // A class or an id selector: ".icon", "#main".
      { re: /(?:^|[\s,>+~])[.#][A-Za-z_-][\w-]*/gm, w: 3, cap: 2 },
      // A pseudo class: ":hover", "::before". Only the known ones, and only
      // behind a name - a word that happens to sit in front of a colon
      // ("Note: ...", "focus: true") is not a pseudo class.
      { re: /[\w)\]]::?(?:hover|focus|focus-visible|focus-within|active|visited|disabled|enabled|checked|unchecked|indeterminate|required|optional|valid|invalid|in-range|out-of-range|read-only|read-write|placeholder|placeholder-shown|default|autofill|link|any-link|target|first-child|last-child|first-of-type|last-of-type|only-child|only-of-type|nth-child|nth-last-child|nth-of-type|nth-last-of-type|not|is|where|has|root|empty|fullscreen|open|closed|before|after|first-letter|first-line|marker|selection|backdrop)\b/g, w: 4, cap: 2 },
      // A declaration whose value is a CSS keyword: "text-align: center".
      { re: /[-\w]+\s*:\s*[^;{}\n]*\b(?:none|auto|inherit|initial|unset|revert|flex|grid|block|inline|absolute|relative|fixed|sticky|static|hidden|visible|bold|normal|italic|solid|dashed|dotted|center|left|right|top|bottom|middle|pointer|default|currentColor|transparent|cover|contain|wrap|nowrap|baseline|column|row|space-between|space-around|space-evenly|flex-start|flex-end|stretch|scale|rotate|translate|blur|ease|linear|infinite|alternate|forwards|both|scroll|local|border-box|padding-box|content-box|all|print|screen|speech|clip|ellipsis|collapse|separate|uppercase|lowercase|capitalize|min-content|max-content|fit-content|minmax)\b/g, w: 3, cap: 2 },
      { re: /--[\w-]+\s*:/g, w: 3, cap: 2 },
      { re: /\b(?:px|rem|vh|vw|ms|fr)\b/g, w: 1, cap: 3 }
    ],
    python: [
      { re: /^\s*def\s+\w+\s*\(/gm, w: 5, cap: 2 },
      { re: /^\s*class\s+\w+/gm, w: 5, cap: 2 },
      { re: /^\s*(?:from|import)\s+[a-zA-Z_.]/gm, w: 3, cap: 2 },
      { re: /\bprint\s*\(/g, w: 3, cap: 2 },
      // An f-string with an interpolation is Python's own shape.
      { re: /\b[fF]'''|\b[fF]"[^"\n]*\{|\b[fF]'[^'\n]*\{/g, w: 3, cap: 2 },
      { re: /\bself\b/g, w: 2, cap: 3 },
      { re: /:\s*$/gm, w: 2, cap: 3 },
      { re: /\b(?:None|True|False|elif|nonlocal|lambda)\b/g, w: 2, cap: 3 },
      { re: /\bdef\b.*:\s*$/gm, w: 2, cap: 2 }
    ],
    ruby: [
      { re: /^\s*def\s+\w+/gm, w: 4, cap: 2 },
      { re: /^\s*end\b/gm, w: 3, cap: 2 },
      { re: /\bputs\b/g, w: 3, cap: 2 },
      { re: /\bdo\s*\|/g, w: 3, cap: 2 },
      { re: /[@$]\w+/g, w: 2, cap: 2 },
      { re: /\brequire(?:_relative)?\b/g, w: 2, cap: 2 },
      { re: /\b(?:elsif|unless)\b/g, w: 2, cap: 2 }
    ],
    shell: [
      { re: /^#!.*$/gm, w: 6, cap: 1 },
      { re: /^\s*(?:sudo|npm|npx|pnpm|yarn|git|curl|wget|docker|kubectl|cd|ls|cat|rm|mv|cp|mkdir|chmod|chown|python3?|node|bash|sh|systemctl|apt|brew|pip)\b/gm, w: 3, cap: 3 },
      { re: /^\s*(?:if|for|while|case|function)\b.*;\s*$/gm, w: 3, cap: 2 },
      { re: /^\s*(?:fi|done|esac|else|elif)\s*$/gm, w: 3, cap: 2 },
      { re: /\bexport\s+\w+=/g, w: 3, cap: 2 },
      { re: /\$\{?\w+\}?/g, w: 1, cap: 3 },
      { re: /&&|\|\|/g, w: 1, cap: 3 }
    ],
    sql: [
      { re: /\bSELECT\b[\s\S]*\bFROM\b/gi, w: 6, cap: 1 },
      { re: /\bINSERT\s+INTO\b/gi, w: 6, cap: 1 },
      { re: /\bCREATE\s+(?:TABLE|INDEX|VIEW|DATABASE)\b/gi, w: 6, cap: 1 },
      { re: /\bUPDATE\b[\s\S]{0,80}\bSET\b/gi, w: 6, cap: 1 },
      { re: /\bDELETE\s+FROM\b/gi, w: 6, cap: 1 },
      { re: /\b(?:WHERE|JOIN|GROUP\s+BY|ORDER\s+BY|HAVING|LIMIT|OFFSET|UNION|INNER|LEFT|RIGHT|ON)\b/gi, w: 2, cap: 4 },
      { re: /\b(?:SELECT|INSERT|UPDATE|DELETE|MERGE|VALUES)\b/gi, w: 4, cap: 2 },
      { re: /\b(?:PRIMARY\s+KEY|FOREIGN\s+KEY|REFERENCES|NOT\s+NULL|DEFAULT|AUTO_INCREMENT)\b/gi, w: 2, cap: 3 }
    ],
    html: [
      { re: /<!DOCTYPE\s+html/gi, w: 6, cap: 1 },
      { re: /<\/?(?:html|head|body|div|span|p|a|ul|ol|li|table|tr|td|th|h[1-6]|section|header|footer|nav|main|form|input|button|script|style|link|meta|title|img|svg|path)\b/gi, w: 3, cap: 6 },
      { re: /\bclass\s*=\s*["']/gi, w: 2, cap: 3 },
      { re: /<\/?[a-z][\w-]*(?:\s[^>]*)?\/?>/gi, w: 1, cap: 4 },
      { re: /&[a-z#0-9]+;/gi, w: 1, cap: 3 }
    ],
    yaml: [
      { re: /^---$/gm, w: 5, cap: 1 },
      // "key: value", but not "scheme://rest" - a bare URL is not a
      // mapping - and not "TODO: fix this" - an all-caps key is an
      // annotation, not a mapping either. The key starts with a word
      // character, so ".icon:hover" is a selector and not a mapping.
      { re: /^\s*(?=[\w.\-]*[a-z])\w[\w.\-]*\s*:\s*(?!\/\/)[^;{}\n]*$/gm, w: 3, cap: 4 },
      { re: /^\s*-\s+\S/gm, w: 1, cap: 3 },
      { re: /^\s+[\w.\-]+\s*:/gm, w: 1, cap: 3 }
    ],
    go: [
      { re: /\bpackage\s+\w+/g, w: 5, cap: 1 },
      { re: /\bfunc\s+\w*\s*\(/g, w: 4, cap: 2 },
      { re: /:=/g, w: 4, cap: 3 },
      { re: /\bimport\s*\(/g, w: 4, cap: 1 },
      { re: /\bfmt\.\w+/g, w: 3, cap: 2 },
      { re: /\b(?:chan|defer\s+\w+|struct\s*\{|interface\s*\{|go\s+func)\b/g, w: 2, cap: 2 }
    ],
    rust: [
      { re: /\bfn\s+\w+\s*\(/g, w: 5, cap: 2 },
      { re: /\blet\s+mut\b/g, w: 5, cap: 2 },
      { re: /\bimpl\b/g, w: 4, cap: 2 },
      { re: /[A-Za-z_]\w*!/g, w: 3, cap: 2 },
      { re: /\b(?:Option|Result|Vec|String|Some|None|Ok|Err)\b/g, w: 3, cap: 3 },
      { re: /\bmatch\b/g, w: 2, cap: 2 },
      { re: /::/g, w: 1, cap: 3 }
    ],
    java: [
      { re: /\bpublic\s+(?:static\s+)?(?:void|class|int|final|abstract)\b/g, w: 5, cap: 2 },
      { re: /\bSystem\.out\.print/g, w: 5, cap: 2 },
      { re: /\bpackage\s+[\w.]+\s*;/g, w: 4, cap: 1 },
      { re: /\bimport\s+java\./g, w: 4, cap: 1 },
      { re: /\b(?:public|private|protected)\s+\w+\s+\w+\s*\(/g, w: 3, cap: 2 },
      { re: /new\s+\w+\s*\(/g, w: 2, cap: 2 }
    ],
    c: [
      { re: /#include\s*[<"]/g, w: 6, cap: 2 },
      { re: /#define\s+\w+/g, w: 4, cap: 2 },
      { re: /\bint\s+main\s*\(/g, w: 5, cap: 1 },
      { re: /\bstd::/g, w: 4, cap: 2 },
      { re: /\b(?:printf|scanf|malloc|free)\b/g, w: 2, cap: 2 },
      { re: /\b(?:int|char|float|double|void|long|short|unsigned)\s+\w+/g, w: 2, cap: 3 }
    ],
    php: [
      { re: /<\?php/gi, w: 7, cap: 1 },
      // A bare $var is weak evidence on its own - shell has $vars too.
      { re: /\$\w+/g, w: 1, cap: 3 },
      { re: /\b(?:echo|print|require|include)\b/g, w: 2, cap: 2 },
      { re: /->\w+/g, w: 2, cap: 2 },
      { re: /\bfunction\s+\w+\s*\(/g, w: 2, cap: 2 }
    ],
    csharp: [
      { re: /\busing\s+System(?:\.[\w.]+)?\s*;/g, w: 6, cap: 2 },
      { re: /\bConsole\.\w+/g, w: 5, cap: 2 },
      { re: /\bnamespace\s+[\w.]+/g, w: 4, cap: 2 },
      { re: /\b(?:public|private|protected|internal|static|void|var)\s+\w+/g, w: 2, cap: 3 },
      { re: /\b(?:public|private|protected)\s+\w+\s*\(/g, w: 2, cap: 2 }
    ],
    diff: [
      { re: /^@@[^\n]*@@/gm, w: 6, cap: 2 },
      { re: /^(?:---|\+\+\+)\s+\S/gm, w: 4, cap: 2 },
      { re: /^[+-]\s?\S/gm, w: 2, cap: 4 }
    ],
    markdown: [
      { re: /^#{1,6}\s+\S/gm, w: 2, cap: 3 },
      { re: /\[[^\]\n]+\]\([^)\n]+\)/g, w: 2, cap: 3 },
      { re: /\*\*[^*\n]+\*\*/g, w: 2, cap: 2 },
      { re: /^```/gm, w: 2, cap: 2 },
      { re: /^\s*[-*+]\s+\S/gm, w: 1, cap: 3 }
    ]
  };

  var MIN_SCORE = 3;
  var MARGIN = 1.25;

  function scoreFeatures(code, features) {
    var total = 0;
    for (var i = 0; i < features.length; i++) {
      var feature = features[i];
      var re = feature.re;
      re.lastIndex = 0;
      var cap = feature.cap || 2;
      var count = 0;
      var match;
      while ((match = re.exec(code)) !== null) {
        count++;
        if (count >= cap) break;
        if (match.index === re.lastIndex) re.lastIndex++;
      }
      total += feature.w * count;
    }
    return total;
  }

  function scoreOf(code, lang) {
    return scoreFeatures(code, FEATURES[lang] || []);
  }

  // TypeScript is JavaScript plus its own vocabulary, so its score is the
  // TypeScript fingerprints plus half of the JavaScript ones. A plain
  // JavaScript snippet therefore never outscores real TypeScript.
  function typescriptScore(code) {
    return scoreOf(code, 'typescript') + scoreOf(code, 'javascript') * 0.5;
  }

  var DETECTORS = [
    { lang: 'css', score: function (code) { return scoreOf(code, 'css'); } },
    { lang: 'javascript', score: function (code) { return scoreOf(code, 'javascript'); } },
    { lang: 'typescript', score: typescriptScore },
    { lang: 'python', score: function (code) { return scoreOf(code, 'python'); } },
    { lang: 'ruby', score: function (code) { return scoreOf(code, 'ruby'); } },
    { lang: 'shell', score: function (code) { return scoreOf(code, 'shell'); } },
    { lang: 'sql', score: function (code) { return scoreOf(code, 'sql'); } },
    { lang: 'html', score: function (code) { return scoreOf(code, 'html'); } },
    { lang: 'yaml', score: function (code) { return scoreOf(code, 'yaml'); } },
    { lang: 'go', score: function (code) { return scoreOf(code, 'go'); } },
    { lang: 'rust', score: function (code) { return scoreOf(code, 'rust'); } },
    { lang: 'java', score: function (code) { return scoreOf(code, 'java'); } },
    { lang: 'c', score: function (code) { return scoreOf(code, 'c'); } },
    { lang: 'php', score: function (code) { return scoreOf(code, 'php'); } },
    { lang: 'csharp', score: function (code) { return scoreOf(code, 'csharp'); } },
    { lang: 'diff', score: function (code) { return scoreOf(code, 'diff'); } },
    { lang: 'markdown', score: function (code) { return scoreOf(code, 'markdown'); } }
  ];

  function looksLikeJson(text) {
    var trimmed = text.trim();
    if (!/^[[{]/.test(trimmed)) return false;
    try {
      var parsed = JSON.parse(trimmed);
      return parsed !== null && typeof parsed === 'object';
    } catch (error) {
      return false;
    }
  }

  /* ---------- the lexer ---------- */
  function tokenize(code, lang) {
    var rules = RULES[lang] || [];
    var tokens = [];
    var plain = '';
    var index = 0;
    var length = code.length;

    function flush() {
      if (!plain) return;
      tokens.push({ type: 'plain', text: plain });
      plain = '';
    }

    while (index < length) {
      var matched = false;
      for (var r = 0; r < rules.length; r++) {
        var current = rules[r];
        current.re.lastIndex = index;
        var match = current.re.exec(code);
        if (!match || !match[0]) continue;
        // The guard sees the match as well as the position: some of them
        // can only tell what a token is by what follows it.
        if (current.guard && !current.guard(code, index, match)) continue;
        flush();
        if (current.parts) {
          for (var p = 0; p < current.parts.length; p++) {
            var part = current.parts[p];
            var text = match[part.group] || '';
            if (text) tokens.push({ type: part.type, text: text });
          }
        } else {
          tokens.push({ type: current.type, text: match[0] });
        }
        index += match[0].length;
        matched = true;
        break;
      }
      if (!matched) {
        plain += code.charAt(index);
        index++;
      }
    }
    flush();
    return tokens;
  }

  /* ---------- language names ---------- */
  var ALIASES = {
    js: 'javascript', javascript: 'javascript', node: 'javascript', mjs: 'javascript', cjs: 'javascript',
    jsx: 'javascript', ts: 'typescript', typescript: 'typescript', tsx: 'typescript',
    json: 'json', jsonc: 'json', json5: 'json',
    html: 'html', htm: 'html', xml: 'html', svg: 'html', vue: 'html',
    css: 'css', scss: 'css', sass: 'css', less: 'css',
    py: 'python', python: 'python', python3: 'python',
    sh: 'shell', bash: 'shell', zsh: 'shell', shell: 'shell', console: 'shell',
    sql: 'sql',
    yaml: 'yaml', yml: 'yaml',
    go: 'go', golang: 'go',
    rs: 'rust', rust: 'rust',
    java: 'java',
    c: 'c', h: 'c', cpp: 'c', 'c++': 'c', cc: 'c', hpp: 'c',
    php: 'php',
    rb: 'ruby', ruby: 'ruby',
    cs: 'csharp', csharp: 'csharp', 'c#': 'csharp',
    diff: 'diff', patch: 'diff',
    md: 'markdown', markdown: 'markdown',
    text: 'text', txt: 'text', plaintext: 'text', plain: 'text'
  };

  var LABELS = {
    javascript: 'javascript',
    typescript: 'typescript',
    json: 'json',
    css: 'css',
    html: 'html',
    python: 'python',
    shell: 'shell',
    sql: 'sql',
    yaml: 'yaml',
    go: 'go',
    rust: 'rust',
    java: 'java',
    c: 'c',
    php: 'php',
    ruby: 'ruby',
    csharp: 'csharp',
    diff: 'diff',
    markdown: 'markdown',
    text: ''
  };

  function normalizeLang(name) {
    if (!name) return '';
    var key = String(name).trim().toLowerCase();
    if (!key) return '';
    return ALIASES[key] || '';
  }

  /* ---------- public API ---------- */
  function detect(code) {
    var text = String(code == null ? '' : code);
    if (!text.trim()) return 'text';
    if (looksLikeJson(text)) return 'json';

    var best = '';
    var bestScore = 0;
    var runnerUp = 0;
    for (var i = 0; i < DETECTORS.length; i++) {
      var value = DETECTORS[i].score(text);
      if (value > bestScore) {
        runnerUp = bestScore;
        bestScore = value;
        best = DETECTORS[i].lang;
      } else if (value > runnerUp) {
        runnerUp = value;
      }
    }
    if (!best || bestScore < MIN_SCORE) return 'text';
    if (runnerUp > 0 && bestScore < runnerUp * MARGIN) return 'text';
    return best;
  }

  // highlight(code, hint) -> { language, label, html }
  // The hint is the fence's info string; an unknown or missing hint falls
  // back to detection.
  function highlightUncached(code, hint) {
    var decoded = decodeEntities(code == null ? '' : String(code));
    var lang = normalizeLang(hint);
    if (!lang) lang = detect(decoded);
    if (!lang || lang === 'text' || !RULES[lang]) {
      return { language: 'text', label: '', html: escapeHtml(decoded) };
    }
    var tokens = tokenize(decoded, lang);
    var html = '';
    for (var i = 0; i < tokens.length; i++) {
      var token = tokens[i];
      if (token.type === 'plain') {
        html += escapeHtml(token.text);
      } else {
        html += '<span class="hl-' + token.type + '">' + escapeHtml(token.text) + '</span>';
      }
    }
    return { language: lang, label: LABELS[lang] || lang, html: html };
  }

  // The chat re-renders the whole reply on every frame while it types, so
  // the same snippet is asked for again and again. This keeps that cheap.
  // The cache is emptied when it gets big, so a long reply cannot grow it
  // without end.
  var CACHE_LIMIT = 256;
  var cache = new Map();

  function highlight(code, hint) {
    var key = (hint || '') + '\u0000' + (code == null ? '' : String(code));
    var cached = cache.get(key);
    if (cached) return cached;
    var result = highlightUncached(code, hint);
    if (cache.size >= CACHE_LIMIT) cache.clear();
    cache.set(key, result);
    return result;
  }

  global.InitiumHighlight = {
    detect: detect,
    highlight: highlight,
    escapeHtml: escapeHtml,
    decodeEntities: decodeEntities,
    label: function (lang) { return LABELS[lang] || ''; }
  };
})(typeof window !== 'undefined' ? window : globalThis);
