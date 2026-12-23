// The Monaco editor's font. Monaco needs the font by name and cannot resolve a
// CSS variable, so the editor does not follow the `mono` token that sets the
// rest of Petrinaut's monospaced text. HASH Mono at its coding width is used
// where the host loads it; otherwise the editor uses JetBrains Mono, which
// Petrinaut's stylesheet bundles.
export const CODE_FONT_FAMILY =
  "'HASH Mono Code', 'JetBrains Mono Variable', monospace";

// The `font-feature-settings` of code, which Monaco would otherwise replace
// with its own. They are the features `HASH Mono Code` has on by default:
// operators such as `=>` and `!==` drawn as one sign (`dlig`), a centred
// asterisk and a true minus (`ss20`), and a dotted zero (`ss15`). Each typed
// character keeps its cell. `calt` is off so that the fallback font draws no
// ligatures of its own.
export const CODE_FONT_FEATURES = '"calt" 0, "dlig" 1, "ss20" 1, "ss15" 1';
