// Validation of LLM-generated Mermaid diagrams.
//
// Design note: this module only JUDGES, it never mutates. A chart either
// parses cleanly or is rejected with the parser's own message, so the
// generation pipeline can hand that exact message back to the model as
// correction feedback (see openwiki: failed diagrams are degraded to a
// text fence together with a fix instruction instead of being silently
// repaired into something that renders but may be wrong).
//
// The mermaid instance is injected; this module itself imports nothing,
// keeping it usable from both Node pipelines and the browser bundle.

/** Structural subset of the mermaid API we rely on. */
interface MermaidParseApi {
  /**
   * Parses diagram text. Resolves with a ParseResult when valid and
   * rejects with an Error when invalid (suppressErrors not set).
   * Verified against the type definitions of mermaid@11.17.2:
   * `parse(text: string, parseOptions?: ParseOptions): Promise<ParseResult>`
   * ("@throws Error if the diagram is invalid and
   * parseOptions.suppressErrors is false or not set").
   */
  parse(text: string): Promise<{ diagramType?: string }>;
}

export type MermaidValidation =
  | { ok: true; diagramType?: string }
  | { ok: false; error: string };

/**
 * Validates diagram text through mermaid's real parser.
 * Returns `ok` with the detected diagram type on success, or `ok: false`
 * with the parser's error message so generators can feed it back to the
 * producing model verbatim.
 */
export async function validateMermaid(
  mermaid: MermaidParseApi,
  chart: string,
): Promise<MermaidValidation> {
  const text = typeof chart === 'string' ? chart.trim() : '';
  if (text.length === 0) {
    return { ok: false, error: 'Empty diagram source' };
  }

  try {
    const result = await mermaid.parse(text);
    return { ok: true, diagramType: result?.diagramType };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
