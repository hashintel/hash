import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";

import { flue } from "@flue/vite";
import {
  defaultClientConditions,
  defaultServerConditions,
  defineConfig,
  type Plugin,
} from "vite";

import { localChatListen } from "./src/server/http/local-origins.ts";

// Resolve Brunch workspace packages to their TypeScript source while serving;
// builds keep dist. See "Loading workspace source in dev" in
// apps/brunch-agent/docs/petrinaut/ARCHITECTURE.md.
const workspaceSourceCondition = "@dev/source";

// flue() externalizes the app's direct dependencies as `name` and `name/*`.
// Rolldown matches external strings exactly, so a subpath import of a linked
// workspace package, such as `@local/hash-backend-utils/logger`, is bundled.
// The bundle then carries winston, and flue's build resolver resolves each
// bare import from the project root rather than the importer, giving winston
// the hoisted ESM `is-stream` 4 instead of its own 2: the built server throws
// `isStream is not a function` on start. Load the logger's package from
// node_modules instead, as flue intends for direct dependencies.
const buildExternals = [/^@local\/hash-backend-utils\//];

const skillTextPrefix = "\0brunch-skill-text:";
const skillTextQuery = "?raw";

// A `SKILL.md?raw` import is the skill's text, not the packaged skill. While
// serving, Vite resolves a `?raw` import through its bare path, which flue()
// refuses as an untransformed skill import, so this serves the text first.
// It runs only while serving; the build reads `?raw` imports without it.
// It does not watch the file: Vite would resolve the watched bare path the
// same way. An edit to a skill's text is picked up on restart.
const skillText = (): Plugin => ({
  name: "brunch-skill-text",
  apply: "serve",
  enforce: "pre",
  resolveId(source, importer) {
    if (
      importer === undefined ||
      !source.startsWith(".") ||
      !source.endsWith(`/SKILL.md${skillTextQuery}`)
    )
      return null;
    return `${skillTextPrefix}${resolve(dirname(importer), source.slice(0, -skillTextQuery.length))}`;
  },
  async load(id) {
    if (!id.startsWith(skillTextPrefix)) return null;
    const path = id.slice(skillTextPrefix.length);
    return `export default ${JSON.stringify(await readFile(path, "utf8"))};`;
  },
});

// No @vitejs/plugin-react: the flue plugin's dev controller owns the whole
// request space and hands every request to app.ts, with no fall-through to
// vite's html middleware — so index.html is app-served and react-refresh's
// preamble injection would never run (recorded Flue fact, spec §10). Vite's
// core esbuild transform still compiles the .tsx modules.
export default defineConfig(({ command }) => ({
  plugins: [skillText(), flue()],
  server: localChatListen,
  ...(command === "serve"
    ? {
        resolve: {
          conditions: [workspaceSourceCondition, ...defaultClientConditions],
        },
        ssr: {
          resolve: {
            conditions: [workspaceSourceCondition, ...defaultServerConditions],
          },
        },
      }
    : { build: { rolldownOptions: { external: buildExternals } } }),
}));
