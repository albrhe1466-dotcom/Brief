'use strict';

// Regression tests for Brief's offline markdown + LaTeX renderer.
// Guards against: infinite markdown loops ("Invalid array length"), raw $ / $$ leaking into the UI,
// \begin{aligned} glitches, and user-typed math showing hashtags / money signs.
const assert = require('assert');
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const html = fs.readFileSync(path.join(__dirname, '..', 'app.html'), 'utf8');

function extractFunction(name) {
  const marker = `function ${name}(`;
  const start = html.indexOf(marker);
  assert(start >= 0, `Missing ${name} in app.html`);
  const rest = html.slice(start + marker.length);
  const m = /\n {6}(?=function |const |let |async function |\/\*)/.exec(rest);
  return html.slice(start, m ? start + marker.length + m.index : undefined).trimEnd();
}

function makeEl(tag) {
  return {
    tag, children: [], attrs: {}, _html: '', className: '', style: {},
    appendChild(c) { this.children.push(c); return c; },
    setAttribute(k, v) { this.attrs[k] = v; },
    querySelectorAll() { return []; },
    set innerHTML(v) { this._html = String(v); if (v === '') this.children = []; },
    get innerHTML() { return this._html; },
    set textContent(v) { this._html = String(v); },
    get textContent() { return this._html; },
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } }
  };
}
const ctx = {
  escapeHtml: (v) => String(v || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
  detectTechKinds: () => [],
  techLogoSvg: () => '',
  createElement: (tag) => makeEl(tag),
  buildCodeBlockElement: () => makeEl('pre'),
  splitTableRow: (l) => l.split('|')
};
vm.createContext(ctx);

const mapStart = html.indexOf('const MATH_SYMBOL_MAP');
const mapEnd = html.indexOf('function splitMathTopLevel(');
assert(mapStart > 0 && mapEnd > mapStart, 'Math symbol map must exist exactly once before the helpers');
assert.strictEqual(html.split('const MATH_SYMBOL_MAP').length - 1, 1, 'The math block must never be duplicated in app.html');
vm.runInContext(html.slice(mapStart, mapEnd).replace(/\bconst /g, 'var '), ctx);
for (const name of ['splitMathTopLevel', 'renderMathEnvironment', 'readBraceGroup', 'renderMathTokens', 'renderMathLatexToHtml', 'looksLikeRealInlineMath', 'renderInlineMarkdown', 'renderMarkdownInto', 'renderMarkdownIntoCore', 'latexExprToReadableUnicode', 'cleanPastedComposerText', 'renderUserMessageHtml']) {
  vm.runInContext(extractFunction(name), ctx, { filename: `app.html:${name}` });
}

function run(code, input) {
  ctx.__input = input;
  return vm.runInContext(code, ctx, { timeout: 2500 });
}
function renderBlocks(md) {
  const c = makeEl('div');
  ctx.__c = c;
  ctx.__md = md;
  vm.runInContext('renderMarkdownInto(__c, __md)', ctx, { timeout: 2500 });
  return c;
}

// 1. No input may hang or throw the markdown renderer (this was the "Invalid array length" bug).
const hostile = [
  '```js title="a"\nconst x = 1;\n```\nok',
  '```python foo\nprint(1)\n```',
  '   ```js\nindented\n   ```',
  '```\n```',
  '```',
  '$$\n\\begin{aligned}',
  '$$',
  '\\[',
  '***\n---\n___',
  '> quote\n> more\n\n- a\n- b\n\n1. x\n2. y',
  '| a | b |\n|---|---|\n| 1 | 2 |',
  'text\n```\ncode never closed',
  '\u0001\u0001 weird \u0001 chars',
  '$$ unfinished math \\frac{1}{',
  'a'.repeat(5000)
];
for (const md of hostile) {
  const c = renderBlocks(md);
  assert(c.children.length >= 1 || c._html.length > 0 || md.length > 0, 'renderer must always finish for: ' + JSON.stringify(md.slice(0, 30)));
}

// 2. The exact prompt that used to break: inline $...$ plus $$\begin{aligned}...$$ with \\ row breaks.
const userPrompt = 'Find all real solutions $(x, y, z)$ for:$$\\begin{aligned} x + y + z &= 3 \\\\ x^2 + y^2 + z^2 &= 3 \\\\ x^3 + y^3 + z^3 &= 3 \\end{aligned}$$';
const userHtml = run('renderUserMessageHtml(__input)', userPrompt);
assert(userHtml && !userHtml.includes('$') && !userHtml.includes('\\begin') && !userHtml.includes('begin'), 'User-typed math must show typeset math, never $, $$ or \\begin');
assert(userHtml.includes('math-table') && userHtml.includes('math-td-r') && userHtml.includes('math-td-l'), 'aligned environments must render as an aligned grid');
assert(userHtml.includes('math-sup') && userHtml.includes('math-var'), 'powers and variables must be typeset');
assert.strictEqual(run('renderUserMessageHtml(__input)', 'Just words and 5 dollars'), null, 'plain text must stay plain');
assert.strictEqual(run('renderUserMessageHtml(__input)', 'it costs $5 and $10 total'), null, 'currency must not be treated as math');

const aiHtml = run('renderInlineMarkdown(__input)', userPrompt);
assert(!aiHtml.includes('$') && !aiHtml.includes('begin'), 'AI replies must never leak $, $$ or \\begin');

// 3. Multi-line display math, cases, matrices, blackboard bold, fractions.
const multi = renderBlocks('Step 1\n\n$$\n\\begin{aligned}\nx + y + z &= 3 \\\\\nx^2 &= 3\n\\end{aligned}\n$$\n\nDone');
assert(multi.children.length >= 3, 'multi-line display math must become its own block');
const cases = run('renderInlineMarkdown(__input)', '$$f(x)=\\begin{cases} 1 & x>0 \\\\ 0 & x\\le 0 \\end{cases}$$');
assert(cases.includes('math-cases') && !cases.includes('$'), 'cases must render with a brace');
const pm = run('renderInlineMarkdown(__input)', '$\\begin{pmatrix} 1 & 2 \\\\ 3 & 4 \\end{pmatrix}$');
assert(pm.includes('math-matrix-p'), 'pmatrix must render as a bracketed grid');
const bb = run('renderInlineMarkdown(__input)', 'Let $x \\in \\mathbb{R}$ and $\\frac{15}{5} = 3$');
assert(bb.includes('\u211d') && bb.includes('math-frac'), 'mathbb and fractions must render');
const streaming = run('renderInlineMarkdown(__input)', 'Working: $$x = \\frac{15}{');
assert(!streaming.includes('$$'), 'unfinished (streaming) display math must never flash raw $$');

// 4. Pasted math & markdown # headings must never leak raw $ or # in composer, user bubbles, or AI replies.
const pastedClean = run('cleanPastedComposerText(__input)', '### Solve This\n' + userPrompt);
assert(!pastedClean.includes('$') && !pastedClean.includes('#') && !pastedClean.includes('\\begin'), 'Pasted math + headings must remove raw $ and # in composer');
assert(pastedClean.includes('x²') && pastedClean.includes('x³'), 'Pasted exponents must convert cleanly to Unicode math');
assert.strictEqual(run('cleanPastedComposerText(__input)', 'It costs $5 and $10 total'), 'It costs $5 and $10 total', 'Pasted currency must stay untouched');
assert.strictEqual(run('cleanPastedComposerText(__input)', '#include <stdio.h>\nint main() {}'), '#include <stdio.h>\nint main() {}', 'Pasted code preprocessor lines must stay untouched');
const userHeadingHtml = run('renderUserMessageHtml(__input)', '### Problem 1\nSolve $x^2 = 9$');
assert(userHeadingHtml && !userHeadingHtml.includes('#') && !userHeadingHtml.includes('$') && userHeadingHtml.includes('user-md-heading'), 'User messages with # headings and math must render without raw # or $');
const deepHeading = renderBlocks('##### Deep Heading\n\n###### Deeper Heading');
assert(deepHeading.children.length === 2 && !deepHeading.children.some((el) => el._html.includes('#')), 'Markdown renderer must render ##### and ###### headings without raw #');

// 5. Markup + wiring that must exist.
assert(html.includes('id="composer-math-preview"') && html.includes('updateComposerMathPreview();'), 'Typing/pasting math must show a live typeset preview');
assert(html.includes('renderUserMessageHtml(msg.text)'), 'Sent user messages must typeset math');
assert(html.includes('cleanPastedComposerText(pastedText)'), 'Paste handler must clean pasted math and markdown hashtags');
assert(/\^\\s\*```\\s\*\(\[\^\\s`\]\*\)\[\^`\]\*\$/.test(html), 'Fence matcher must accept info strings');

console.log('Math render regression tests passed: no markdown hangs, typeset aligned/cases/matrices, no raw $ or # on paste, type, send, or AI replies.');
