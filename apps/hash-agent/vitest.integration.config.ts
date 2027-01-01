import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/integration/**/*.test.ts"],
    // These tests create a database and a role on the compose Postgres and run
    // the `migrate` script as a child process, so they take seconds where a
    // unit test takes milliseconds. The values match `apps/brunch-agent`.
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
