import { fileURLToPath } from "node:url";

import typescript from "typescript/package.json" with { type: "json" };
import { configDefaults, defineConfig } from "vitest/config";

import type { ViteUserConfig } from "vitest/config";

const integration = "**/*.integration.test.{ts,tsx}";

// The hoisted `tsc` can point to TypeScript 6 through @typescript/old.
const checker = fileURLToPath(
  new URL(typescript.bin.tsc, import.meta.resolve("typescript/package.json")),
);

const config: ViteUserConfig = defineConfig({
  test: {
    typecheck: { enabled: true, checker },
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          exclude: [...configDefaults.exclude, integration],
        },
      },
      {
        extends: true,
        test: {
          name: "integration",
          include: [integration],
          typecheck: { include: [integration] },
        },
      },
    ],
  },
});

export default config;
