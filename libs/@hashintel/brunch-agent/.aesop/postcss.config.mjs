import { fileURLToPath } from "node:url";

import pandacss from "@pandacss/dev/postcss";

const packageRoot = fileURLToPath(new URL("..", import.meta.url));

/**
 * The library's Panda config, run as a host runs it. Kept apart from the Vite
 * config, whose PostCSS types come from another copy of PostCSS.
 */
export default {
  plugins: [
    pandacss({ configPath: `${packageRoot}panda.config.ts`, cwd: packageRoot }),
  ],
};
