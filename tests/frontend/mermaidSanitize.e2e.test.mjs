// End-to-end test: real mermaid.render() against a DOM (jsdom), proving
// the actual failure from issue #437 and that sanitize + repair fix it.
// This is NOT a mock: the charts go through mermaid's real parser,
// layout engine and renderer, exactly like in the browser.
//
// Prerequisites: jsdom (dev dependency) and the repo's mermaid package.
// When they are not installed (e.g. when these files are applied to an
// environment that only carries the frontend unit tests), the tests are
// reported as skipped instead of failing.

import assert from 'node:assert/strict';
import { describe, test } from 'node:test';

const SKIP_REASON =
  'e2e prerequisites missing (npm i jsdom mermaid) — skipped outside this fork';

let setup = null;
try {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost/',
    pretendToBeVisual: true,
  });
  // ---- Browser environment for mermaid (must exist BEFORE importing it,
  // so its bundled DOMPurify binds to our window) ----
  global.window = dom.window;
  global.document = dom.window.document;
  // Node >= 21 exposes navigator as a read-only getter.
  Object.defineProperty(global, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
  });
  global.CSSStyleSheet = dom.window.CSSStyleSheet;

  // jsdom has no SVG geometry APIs; mermaid only uses them for text
  // measurement fallbacks. Provide neutral geometry shims.
  dom.window.Element.prototype.getBBox = function getBBox() {
    return { x: 0, y: 0, width: 100, height: 20 };
  };
  dom.window.SVGElement.prototype.getBBox = dom.window.Element.prototype.getBBox;
  dom.window.SVGElement.prototype.getCTM = function getCTM() {
    return { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
  };
  global.createRange = () => ({
    setEnd() {},
    setStart() {},
    getBoundingClientRect: () => ({ width: 0, height: 0 }),
    commonAncestorContainer: dom.window.document.body,
  });

  const { default: mermaid } = await import('mermaid');
  setup = { mermaid };
} catch {
  setup = null;
}

function available() {
  return setup !== null;
}

/** Returns the initialized mermaid instance for render tests. */
function getMermaid() {
  if (!setup) throw new Error(SKIP_REASON);
  if (!setup.initialized) {
    setup.mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'loose',
      suppressErrorRendering: true,
    });
    setup.initialized = true;
  }
  return setup.mermaid;
}

const { sanitizeMermaid, repairMermaidChart } = await import(
  '../../src/utils/mermaidSanitize.ts'
);

describe('mermaid e2e (issue #437 pipeline)', () => {
  const ISSUE_437_STYLE =
    // LLM artifacts as in the bug report: fence remnants, typographic
    // quotes, unquoted parentheses in a label.
    '```mermaid\n' +
    'flowchart TD\n' +
    'A[Server (v10.9)] --> B[Client “ok”]\n' +
    '```';

  const BROKEN_CHART =
    'flowchart TD\n' + // survives sanitization untouched
    'C[broken (paren\n'; // still rejected -> repair round drops it

  test('raw chart reproduces the reported syntax error', { skip: !available() && SKIP_REASON }, async () => {
    const mermaid = getMermaid();
    await assert.rejects(() => mermaid.render('m-e2e-raw', ISSUE_437_STYLE));
  });

  test('sanitized chart renders to real SVG', { skip: !available() && SKIP_REASON }, async () => {
    const mermaid = getMermaid();
    const sanitized = sanitizeMermaid(ISSUE_437_STYLE);
    assert.ok(!sanitized.includes('```'), sanitized);
    const { svg } = await mermaid.render('m-e2e-san', sanitized);
    assert.match(svg, /^<svg[\s>]/);
    assert.match(svg, /aria-roledescription="flowchart-v2"/);
  });

  test('sanitization is idempotent on the rendered input', () => {
    assert.equal(sanitizeMermaid(sanitizeMermaid(ISSUE_437_STYLE)), sanitizeMermaid(ISSUE_437_STYLE));
  });

  test('chart still failing after sanitization renders via repair round', { skip: !available() && SKIP_REASON }, async () => {
    const mermaid = getMermaid();
    const sanitized = sanitizeMermaid(BROKEN_CHART);
    let firstError = null;
    try {
      await mermaid.render('m-e2e-rep1', sanitized);
    } catch (err) {
      firstError = err;
    }
    assert.ok(firstError, 'expected sanitized broken chart to be rejected by mermaid');

    const repaired = repairMermaidChart(sanitized);
    assert.ok(repaired.trim().length > 0);
    const { svg } = await mermaid.render('m-e2e-rep2', repaired);
    assert.match(svg, /^<svg[\s>]/);
  });
});
