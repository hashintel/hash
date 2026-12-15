import { defineConfig } from "@local/oxlint";

import tsdoc from "./tsdoc.json" with { type: "json" };

import type { OxlintConfig } from "oxlint";

const config: OxlintConfig = defineConfig({
  frameworks: ["effect", "vitest"],
  runtime: "browser",
  additionalDefinedJsDocTags: tsdoc.tagDefinitions.map(({ tagName }) =>
    tagName.slice(1),
  ),
  rules: {
    "effecttsgo/unstable-api-usage": "allow", // we make deliberate use of unstable APIs, to avoid external dependencies
    "jsdoc/require-throws-type": "allow", // TSDoc has no braces after `@throws`, so the thrown type opens the tag's text
  },
  overrides: [
    {
      files: [
        "src/Program/Expression*.ts",
        "tests/package.integration.test.ts",
      ],
      rules: {
        "unicorn/no-thenable": "allow", // HashQL branch records and user fields use then as data, not a Promise continuation.
      },
    },
    {
      files: ["src/Client.ts", "src/Client.test.ts"],
      rules: {
        "typescript/promise-function-async": "allow", // `Client.runPromise` returns the promise of an Effect it runs, and its cases stand in for `fetch`.
      },
    },
    {
      files: ["src/**/*.ts"],
      rules: {
        "unicorn/filename-case": [
          "deny", // Module files follow Effect naming conventions.
          { cases: { pascalCase: true, kebabCase: true } },
        ],
      },
    },
  ],
});

export default config;
