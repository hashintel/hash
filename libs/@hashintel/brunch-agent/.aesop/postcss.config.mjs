import path from "node:path";
import { fileURLToPath } from "node:url";

import pandacss from "@pandacss/dev/postcss";

const packageRoot = fileURLToPath(new URL("..", import.meta.url));

/**
 * The sandbox's PostCSS step: the library's own Panda config, run as a host
 * runs it, so the stories' stylesheet holds Brunch's `css()` utilities and
 * the design system's tokens.
 */
export default {
  plugins: [
    pandacss({
      configPath: path.join(packageRoot, "panda.config.ts"),
      cwd: packageRoot,
    }),
  ],
};
