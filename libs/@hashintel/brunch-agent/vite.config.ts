import { fileURLToPath } from "node:url";

import react from "@vitejs/plugin-react";
import { dts } from "rolldown-plugin-dts";
import { replacePlugin } from "rolldown/plugins";
import { defaultClientConditions, defaultServerConditions } from "vite";
import { defineConfig } from "vitest/config";

import packageManifest from "./package.json" with { type: "json" };

/** Resolves Brunch workspace packages, this one included, to their source. */
const workspaceSourceCondition = "@dev/source";

// Each export that imports `./dist/<name>.js` is built as entry `<name>` from
// its source-condition path, so `exports` alone lists the entries.
const entries = Object.fromEntries(
  Object.values(packageManifest.exports).flatMap((target) => {
    if (typeof target === "string") {
      return [];
    }
    const entryName = /^\.\/dist\/(?<name>.+)\.js$/.exec(target.import)?.groups
      ?.name;
    return entryName
      ? [
          [
            entryName,
            fileURLToPath(
              new URL(target[workspaceSourceCondition], import.meta.url),
            ),
          ],
        ]
      : [];
  }),
);

// Declarations are generated only for an export whose `types` names a file in
// `dist`. The others still point `types` at their source.
const declarationEntries = Object.values(packageManifest.exports).flatMap(
  (target) =>
    typeof target !== "string" && target.types.startsWith("./dist/")
      ? [target[workspaceSourceCondition].replace(/^\.\//, "")]
      : [],
);

// The package's own name stays external, so `./client` and `./ui` load the
// contracts from the root entry's output rather than a second copy.
const externalPackageNames = [
  packageManifest.name,
  ...Object.keys({
    ...packageManifest.dependencies,
    ...packageManifest.peerDependencies,
  }),
];

const isExternal = (moduleId: string): boolean =>
  moduleId.startsWith("node:") ||
  externalPackageNames.some(
    (packageName) =>
      moduleId === packageName || moduleId.startsWith(`${packageName}/`),
  );

export default defineConfig(({ command }) => ({
  build: {
    lib: {
      entry: entries,
      fileName: (_format, entryName) => `${entryName}.js`,
      formats: ["es"],
    },
    rolldownOptions: {
      external: isExternal,
    },
    sourcemap: true,
  },
  // rolldown-plugin-dts emits declaration modules that Vite must not
  // transform as JavaScript. Setting this replaces Vite's default exclusion.
  oxc: {
    exclude: [/\.js$/, /\.d\.[cm]?ts$/],
  },
  // The pre-run check's worker is inlined as a string, which no host bundler
  // rewrites, so it must not read Node's `process` in a browser. Immer reads
  // `process.env.NODE_ENV` as it loads; TypeScript reaches its Node paths
  // only through the guards below, which Petrinaut's language worker
  // replaces the same way, so the minifier drops those paths.
  worker: {
    plugins: () => [
      replacePlugin({
        "process.env.NODE_ENV": '"production"',
        "typeof window": '"undefined"',
        "typeof process": "'undefined'",
        "typeof process.versions.pnp": "'undefined'",
      }),
      // An empty end delimiter, since `\b` can't match after `)`; the
      // lookbehind leaves the function's own definition alone.
      replacePlugin(
        { "isNodeLikeSystem()": "false" },
        { delimiters: ["(?<!function )\\b", ""] },
      ),
    ],
  },
  plugins: [
    command === "build" &&
      dts({
        generator: "tsgo",
        cwd: fileURLToPath(new URL(".", import.meta.url)),
        entry: declarationEntries,
      }),
    // The React Compiler, as the website compiled `./ui` before it moved
    // here. Workspace `dist/` outputs are prebuilt `jsx()` calls the
    // compiler misreads, so they are skipped, as Petrinaut's build does.
    // The declaration modules rolldown-plugin-dts generates are not code.
    react({
      exclude: [
        /\.d\.[cm]?ts$/,
        /[\\/]node_modules[\\/]/,
        /[\\/]libs[\\/]@hashintel[\\/][^\\/]+[\\/]dist[\\/]/,
      ],
      compiler: {
        target: "19",
        compilationMode: "infer",
        panicThreshold: "all_errors",
      },
    }),
  ],
  ...(command === "serve"
    ? {
        resolve: {
          conditions: [workspaceSourceCondition, ...defaultClientConditions],
        },
        // Node-environment tests resolve through SSR, which has its own
        // conditions; without the source condition this package's self-imports
        // would need its `dist`, which a test run does not build. Vitest's own
        // SSR default leaves out `module`, whose builds Node cannot import.
        ssr: {
          resolve: {
            conditions: [
              workspaceSourceCondition,
              ...defaultServerConditions.filter(
                (condition) => condition !== "module",
              ),
            ],
          },
        },
      }
    : {}),
  test: {
    include: ["src/**/*.test.{ts,tsx}"],
    setupFiles: ["./vitest.setup.ts"],
  },
}));
