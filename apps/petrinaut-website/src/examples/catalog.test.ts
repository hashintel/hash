import { describe, expect, it } from "vitest";

import { compileScenario, normalizeSDCPN } from "@hashintel/petrinaut-core";

import {
  latestOrNewNetInStorage,
  saveNetInStorage,
} from "../main/app/local-storage-demo/use-local-storage-sdcpns";
import {
  exampleCatalog,
  exampleSlugs,
  loadExample,
  loadExampleRuntime,
  type ExampleCatalogEntry,
} from "./catalog";

const isCoreExample = (
  entry: ExampleCatalogEntry,
): entry is ExampleCatalogEntry & { source: { kind: "core-example" } } =>
  entry.source.kind === "core-example";

const createStorage = (): Storage => {
  const values = new Map<string, string>();

  return {
    get length() {
      return values.size;
    },
    clear: () => values.clear(),
    getItem: (key: string) => values.get(key) ?? null,
    key: (index: number) => [...values.keys()][index] ?? null,
    removeItem: (key: string) => {
      values.delete(key);
    },
    setItem: (key: string, value: string) => {
      values.set(key, value);
    },
  };
};

describe("example catalog", () => {
  it("has a catalog entry for every slug", () => {
    // isExampleSlug gates the routes on exampleSlugs while loadExample
    // resolves the entry with a non-null assertion; this pins the two lists
    // to each other so a slug without an entry fails here, not at render.
    expect(exampleCatalog.map((entry) => entry.slug).toSorted()).toEqual(
      [...exampleSlugs].toSorted(),
    );
  });

  it.each(exampleCatalog)(
    "loads $slug with bounded scenario parameters and matching generated HIR",
    async (entry) => {
      const [example, runtime] = await Promise.all([
        loadExample(entry.slug),
        loadExampleRuntime(entry.slug),
      ]);

      expect(example.catalog).toBe(entry);

      for (const scenario of example.definition.scenarios ?? []) {
        expect(scenario.initialState.type).toBe("adhoc");
        expect(runtime.scenarioHirById).toHaveProperty(scenario.id);
        const compiled = compileScenario(
          scenario,
          runtime.scenarioHirById[scenario.id]!,
          example.definition.parameters,
          example.definition.places,
          example.definition.types,
        );
        expect(compiled.ok, JSON.stringify(compiled)).toBe(true);

        for (const parameter of scenario.scenarioParameters) {
          const bounds = entry.parameterBounds[parameter.identifier];
          expect(bounds, parameter.identifier).toBeDefined();
          expect(bounds!.min).toBeLessThanOrEqual(parameter.default);
          expect(bounds!.max).toBeGreaterThanOrEqual(parameter.default);
          expect(bounds!.step).toBeGreaterThan(0);
        }
      }
    },
  );

  it.each(exampleCatalog.filter(isCoreExample))(
    "titles $slug after the core example it publishes",
    async (entry) => {
      // The oEmbed function reads titles from the import-free metadata, so
      // the catalog repeats each core title; this keeps the copy honest.
      const examples = await import("@hashintel/petrinaut-core/examples");

      expect(examples[entry.source.exportName].title).toBe(entry.title);
    },
  );

  it.each(exampleCatalog)(
    "saves $slug as a local copy that this build opens again",
    async (entry) => {
      const { definition } = await loadExample(entry.slug);
      const storage = createStorage();

      // The net a document handle holds, which "Make a local copy" saves.
      const copy = saveNetInStorage(storage, {
        petriNetDefinition: normalizeSDCPN(definition),
        title: entry.title,
      });

      expect(latestOrNewNetInStorage(storage).id).toBe(copy.id);
    },
  );

  it("caches one model/runtime load per example", async () => {
    const entry = exampleCatalog[0]!;
    const [firstExample, secondExample, firstRuntime, secondRuntime] =
      await Promise.all([
        loadExample(entry.slug),
        loadExample(entry.slug),
        loadExampleRuntime(entry.slug),
        loadExampleRuntime(entry.slug),
      ]);

    expect(secondExample).toBe(firstExample);
    expect(secondRuntime).toBe(firstRuntime);
  });
});
