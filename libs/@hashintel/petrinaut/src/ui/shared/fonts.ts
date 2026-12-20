// The Monaco editor's font. Monaco needs the font by name and cannot resolve a
// CSS variable, so the editor does not follow the `mono` token that sets the
// rest of Petrinaut's monospaced text. HASH Mono is used where the host loads
// it; otherwise the editor uses JetBrains Mono, which Petrinaut's stylesheet
// bundles.
export const CODE_FONT_FAMILY =
  "'HASH Mono', 'JetBrains Mono Variable', monospace";
