import { describe, expect, it } from "vitest";

import { createDefaultRegistry } from "./providers";
import { parseModelId } from "./registry";

describe("the model registry", () => {
  it("reads provider/model ids, a bare id being Claude", () => {
    expect(parseModelId("anthropic/claude-sonnet-5-5")).toEqual({
      provider: "anthropic",
      model: "claude-sonnet-5-5",
    });
    expect(parseModelId("claude-opus-5-5")).toEqual({
      provider: "anthropic",
      model: "claude-opus-5-5",
    });
    expect(parseModelId("offline/search")).toEqual({
      provider: "offline",
      model: "search",
    });
  });

  it("resolves a model that needs no key, and refuses one whose key is missing", () => {
    const registry = createDefaultRegistry();
    expect(registry.resolve("offline/search", "medium", {})).toMatchObject({
      ok: true,
      provider: { id: "offline/search" },
    });
    expect(
      registry.resolve("anthropic/claude-opus-5-5", "medium", {}),
    ).toMatchObject({
      ok: false,
      reason: expect.stringContaining("ANTHROPIC_API_KEY"),
    });
    expect(
      registry.resolve("anthropic/claude-opus-5-5", "medium", {
        anthropic: "key",
      }),
    ).toMatchObject({
      ok: true,
      provider: { id: "anthropic/claude-opus-5-5" },
    });
    expect(registry.resolve("nobody/x", "medium", {})).toMatchObject({
      ok: false,
      reason: expect.stringContaining("no provider"),
    });
  });

  it("takes keys from the environment and reports readiness without the keys", () => {
    const registry = createDefaultRegistry();
    const credentials = registry.credentialsFromEnv({
      ANTHROPIC_API_KEY: " sk-test ",
      OTHER: "x",
    });
    expect(credentials).toEqual({ anthropic: "sk-test" });
    const catalogue = registry.catalogue(credentials);
    expect(catalogue.map((entry) => [entry.provider, entry.ready])).toEqual([
      ["anthropic", true],
      ["offline", true],
    ]);
    expect(JSON.stringify(catalogue)).not.toContain("sk-test");
    expect(catalogue[0]?.models[0]?.id).toBe("anthropic/claude-opus-5-5");
  });
});
