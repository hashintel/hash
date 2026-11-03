import { describe, expect, it } from "vitest";

import { modelGroups, readinessOf } from "./models";

import type { CatalogueEntry } from "./protocol";

const catalogue: CatalogueEntry[] = [
  {
    provider: "anthropic",
    label: "Anthropic",
    ready: false,
    credentialEnv: "ANTHROPIC_API_KEY",
    models: [{ id: "anthropic/claude-opus-5-5", label: "Opus" }],
  },
  {
    provider: "offline",
    label: "Offline",
    ready: true,
    credentialEnv: null,
    models: [{ id: "offline/search", label: "Search" }],
  },
];

describe("modelGroups", () => {
  it("adds a chosen model the catalogue does not list to its provider", () => {
    const groups = modelGroups(catalogue, "claude-haiku-5-5");
    expect(groups[0]?.models.map((model) => model.id)).toEqual([
      "claude-haiku-5-5",
      "anthropic/claude-opus-5-5",
    ]);
  });

  it("leaves the catalogue alone when it lists the model", () => {
    expect(modelGroups(catalogue, "offline/search")).toHaveLength(2);
  });
});

describe("readinessOf", () => {
  it("names the key a provider waits for", () => {
    expect(readinessOf(catalogue, "anthropic/claude-opus-5-5")).toEqual({
      ready: false,
      provider: "anthropic",
      credentialEnv: "ANTHROPIC_API_KEY",
    });
    expect(readinessOf(catalogue, "offline/search")).toEqual({ ready: true });
  });
});
