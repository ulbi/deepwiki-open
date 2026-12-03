// Tests for the mermaid validator module (src/utils/mermaidValidator.ts).
//
// Validation is integration-level by design: it must go through
// mermaid's real parser, so its result matches what rendering does.
// Requires jsdom + mermaid; skipped with a reason when they are absent.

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
  // Browser globals must exist BEFORE importing mermaid, so its bundled
  // DOMPurify binds to our window.
  global.window = dom.window;
  global.document = dom.window.document;
  Object.defineProperty(global, 'navigator', {
    value: dom.window.navigator,
    configurable: true,
  });
  global.CSSStyleSheet = dom.window.CSSStyleSheet;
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

const { validateMermaid } = await import('../../src/utils/mermaidValidator.ts');

describe('validateMermaid', () => {
  test('accepts a valid flowchart', { skip: !available() && SKIP_REASON }, async () => {
    const mermaid = getMermaid();
    const result = await validateMermaid(mermaid, 'flowchart TD\nA --> B');
    assert.equal(result.ok, true);
    assert.equal(result.diagramType, 'flowchart-v2');
  });

  test('rejects an unknown diagram keyword with the parser message', { skip: !available() && SKIP_REASON }, async () => {
    const mermaid = getMermaid();
    const result = await validateMermaid(mermaid, 'wrong\na --> b');
    assert.equal(result.ok, false);
    assert.ok(result.error.length > 0);
    assert.match(result.error, /No diagram type detected|Cannot|unknown/i);
  });

  test('rejects a broken edge declaration and reports the message', { skip: !available() && SKIP_REASON }, async () => {
    const mermaid = getMermaid();
    const result = await validateMermaid(mermaid, 'flowchart TD\nA[Start -->\n');
    assert.equal(result.ok, false);
    assert.ok(typeof result.error === 'string' && result.error.length > 0);
  });

  test('rejects empty input', { skip: !available() && SKIP_REASON }, async () => {
    const mermaid = getMermaid();
    const result = await validateMermaid(mermaid, '');
    assert.equal(result.ok, false);
    assert.ok(result.error.includes('Empty'));
  });
});
