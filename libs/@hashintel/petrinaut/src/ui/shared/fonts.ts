// The Monaco editor's font. Monaco needs the font by name and cannot resolve a
// CSS variable, so the editor does not follow the `mono` token that sets the
// rest of Petrinaut's monospaced text. HASH Mono is used where the host loads
// it; otherwise the editor uses JetBrains Mono, which Petrinaut's stylesheet
// bundles.
export const CODE_FONT_FAMILY =
  "'HASH Mono', 'JetBrains Mono Variable', monospace";

// HASH Mono's coding width, as a percentage of its normal character cell. A
// font with no width axis ignores it.
export const CODE_FONT_WIDTH = 90;

// The `font-variation-settings` that set the coding width in Monaco, which
// has no option for `font-stretch`.
export const CODE_FONT_VARIATIONS = `"wdth" ${CODE_FONT_WIDTH}`;

// The `font-feature-settings` of code in HASH Mono: operators such as `=>` and
// `!==` drawn as one sign (`dlig`), a centred asterisk and a true minus
// (`ss20`), and a dotted zero (`ss15`). Each typed character keeps its cell.
// `calt` is off so that the fallback font draws no ligatures of its own.
export const CODE_FONT_FEATURES = '"calt" 0, "dlig" 1, "ss20" 1, "ss15" 1';
