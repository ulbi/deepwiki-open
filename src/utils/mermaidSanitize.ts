// Sanitizing and repairing LLM-generated Mermaid diagrams.
//
// LLM output frequently renders as a "Syntax error in text" box
// (see GitHub issue #437) because of stray markdown fences, typographic
// characters and unquoted special characters in node labels.
//
// - sanitizeMermaid() applies safe, always-on cleanups.
// - repairMermaidChart() is the second-round fallback used when Mermaid
//   still rejects the sanitized chart: it aggressively drops the lines
//   that break parsing so the rest of the diagram still renders.

const TYPOGRAPHIC_MAP: Record<string, string> = {
  '“': '"', // left double quotation mark
  '”': '"', // right double quotation mark
  '‘': "'", // left single quotation mark
  '’': "'", // right single quotation mark
  '–': '-', // en dash
  '—': '-', // em dash
  '…': '...', // horizontal ellipsis
};

// Matches one square-bracket label: [ ... ] within a single line.
const LABEL_RE = /\[([^\][\n]*)\]/g;

// Characters that break Mermaid when they appear unquoted inside a label.
const UNSAFE_LABEL_CHARS = /[()"<>{}|&]/;

/** Turns unsafe characters into valid Mermaid entity escapes. */
function escapeForLabel(text: string): string {
  return text
    .replace(/&(?!#\w+;|amp;|lt;|gt;)/g, '&amp;')
    .replace(/</g, '#lt;')
    .replace(/>/g, '#gt;')
    .replace(/"/g, '#quot;');
}

function quoteIfNeeded(content: string): string {
  const isQuoted =
    content.startsWith('"') && content.endsWith('"') && content.length >= 2;
  if (isQuoted) {
    return `"${escapeForLabel(content.slice(1, -1))}"`;
  }
  if (!UNSAFE_LABEL_CHARS.test(content)) {
    return content;
  }
  return `"${escapeForLabel(content)}"`;
}

function transformLabels(line: string): string {
  // Skip Mermaid comments so they are not mangled.
  if (/^\s*%%/.test(line)) return line;
  return line.replace(LABEL_RE, (_match, label) => `[${quoteIfNeeded(label)}]`);
}

/**
 * Applies always-safe cleanups to a diagram string:
 * normalizes line endings, strips markdown code fences (and fence
 * remnants such as a bare "mermaid" line), converts typographic quotes
 * and dashes to ASCII, and quotes/escapes unsafe node labels.
 */
export function sanitizeMermaid(chart: string): string {
  let out = chart.replace(/\r\n?/g, '\n').trim();
  for (const [from, to] of Object.entries(TYPOGRAPHIC_MAP)) {
    out = out.split(from).join(to);
  }

  const lines = out.split('\n');
  const kept: string[] = [];
  for (const rawLine of lines) {
    if (/^\s*```/.test(rawLine)) continue; // ```mermaid ... ``` fences
    kept.push(rawLine);
  }
  // Fence remnant without backticks: a lone bare "mermaid" first line.
  while (
    kept.length > 0 &&
    /^mermaid\s*$/.test(kept[0].trim())
  ) {
    kept.shift();
  }

  return kept.map(transformLabels).join('\n').trim();
}

/**
 * Aggressive second-round repair for charts Mermaid still rejects after
 * sanitization:
 * - drops lines whose brackets or parentheses are unbalanced,
 * - drops an incomplete trailing edge declaration (arrow with no target).
 */
export function repairMermaidChart(chart: string): string {
  const lines = chart.replace(/\r\n?/g, '\n').split('\n').filter((l) => l.trim().length > 0);
  const kept: string[] = [];

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    const isLast = i === lines.length - 1;

    // Incomplete trailing edge: ends directly on an arrow with no target.
    if (isLast && /(--->|-->|-\.->|===>|~~~)\s*$/.test(trimmed)) {
      continue;
    }

    if (hasBalancedDelimiters(trimmed)) {
      kept.push(line);
    }
  }

  // Never return an empty diagram: keep at least the diagram header.
  if (kept.length === 0) {
    return sanitizeMermaid(chart).split('\n')[0] ?? '';
  }

  return kept.join('\n').trim();
}

function hasBalancedDelimiters(line: string): boolean {
  // Ignore quoted spans so labels may legitimately contain delimiters.
  const stripped = line.replace(/"(?:[^"]|#quot;)*"/g, '');
  const counts: Record<string, number> = { '[': 0, ']': 0, '(': 0, ')': 0, '{': 0, '}': 0 };
  for (const ch of stripped) {
    if (ch in counts) counts[ch]++;
  }
  return counts['['] === counts[']'] && counts['('] === counts[')'] && counts['{'] === counts['}'];
}
