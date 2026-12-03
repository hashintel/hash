/**
 * The token encoding playground, as a page embeds it: the reader declares the
 * dimensions of a token type, writes one token, and reads the bytes Petrinaut
 * Core packs it into.
 *
 * This file is all a page loads with the figure. The playground and the part
 * of the engine it runs arrive when the figure first comes near the viewport.
 */

import { lazyFigure } from "./lazy-figure";

export const TokenEncodingPlayground = lazyFigure(
  "Token encoding playground",
  async () =>
    (await import("./token-encoding-playground/playground")).Playground,
);
