import assert from 'node:assert/strict';
import { test } from 'node:test';

import { sanitizeMermaid, repairMermaidChart } from '../../src/utils/mermaidSanitize.ts';

test('strips markdown code fences around the diagram', () => {
  const input = '```mermaid\nflowchart TD\nA --> B\n```\n';
  assert.equal(sanitizeMermaid(input), 'flowchart TD\nA --> B');
});

test('drops a stray bare "mermaid" first line', () => {
  const input = 'mermaid\nflowchart TD\nA --> B';
  assert.equal(sanitizeMermaid(input), 'flowchart TD\nA --> B');
});

test('normalizes line endings and trailing whitespace', () => {
  const input = 'flowchart TD\r\nA --> B   \r\n';
  assert.equal(sanitizeMermaid(input), 'flowchart TD\nA --> B');
});

test('converts typographic quotes and dashes to ASCII', () => {
  const input = 'flowchart TD\nA[“start”] --> B[end–now]';
  const out = sanitizeMermaid(input);
  assert.ok(!/[“”–—…]/.test(out), `typographic chars remain: ${out}`);
});

test('quotes square-bracket labels containing parentheses', () => {
  const input = 'flowchart TD\nA[Start (v1)] --> B[End]';
  assert.equal(
    sanitizeMermaid(input),
    'flowchart TD\nA["Start (v1)"] --> B[End]'
  );
});

test('escapes double quotes inside square-bracket labels as #quot;', () => {
  const input = 'flowchart TD\nA["say "hello" now"] --> B[End]';
  assert.equal(
    sanitizeMermaid(input),
    'flowchart TD\nA["say #quot;hello#quot; now"] --> B[End]'
  );
});

test('escapes angle brackets and ampersands in square-bracket labels', () => {
  const input = 'flowchart TD\nA[a < b & c > d] --> B[End]';
  assert.equal(
    sanitizeMermaid(input),
    'flowchart TD\nA["a #lt; b &amp; c #gt; d"] --> B[End]'
  );
});

test('leaves valid diagrams untouched', () => {
  const input = 'flowchart TD\nA["already (quoted)"] --> B\nB --> C{choice}';
  assert.equal(sanitizeMermaid(input), input);
});

// ---- repair round (applied when mermaid still rejects the chart) ----

test('repair drops lines with unbalanced brackets or parens', () => {
  const input = 'flowchart TD\nA --> B[(ok)]\nC[broken (paren\nD --> E[unclosed';
  const out = repairMermaidChart(input);
  assert.ok(!out.includes('C['), out);
  assert.ok(!out.includes('[unclosed'), out);
  assert.ok(out.includes('A --> B[(ok)]'), out);
  assert.ok(out.startsWith('flowchart TD'), out);
});

test('repair drops an incomplete trailing edge without an arrow target', () => {
  const input = 'flowchart TD\nA --> B\nC -->';
  const out = repairMermaidChart(input);
  assert.equal(out.trim().split('\n').pop(), 'A --> B');
});

test('repair never returns an empty diagram', () => {
  const input = 'flowchart TD\nC[broken (paren';
  assert.ok(repairMermaidChart(input).trim().length > 0);
});
