import { describe, expect, it } from "vitest";
import { z } from "zod";

import { compileScenario, metricBodiesOf } from "@hashintel/petrinaut-core";

import {
  exampleCatalog,
  exampleSlugs,
  loadExample,
  loadExampleRuntime,
  type ExampleCatalogEntry,
} from "./catalog";

/** The model files as they are stored, before the editor reads them. */
const modelFiles = import.meta.glob<unknown>("./models/*.json", {
  eager: true,
  import: "default",
});

/** The metrics of a stored model file, with whatever keys each holds. */
const modelFileSchema = z.object({
  metrics: z.array(z.looseObject({ name: z.string() })).default([]),
});

const isCoreExample = (
  entry: ExampleCatalogEntry,
): entry is ExampleCatalogEntry & { source: { kind: "core-example" } } =>
  entry.source.kind === "core-example";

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
          const bounds = entry.parameterBounds[parameter.name];
          expect(bounds, parameter.name).toBeDefined();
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

  it.each(Object.entries(modelFiles))(
    "holds each metric of %s as an expression, with no code beside it",
    (_path, file) => {
      const stored = modelFileSchema.parse(file).metrics;

      expect(
        stored
          .filter(
            (metric) =>
              typeof metric.expression !== "string" ||
              metric.expression.trim() === "" ||
              "code" in metric,
          )
          .map((metric) => metric.name),
      ).toEqual([]);
    },
  );

  it.each(exampleCatalog)(
    "writes the metrics of $slug as expressions that check",
    async (entry) => {
      const { definition } = await loadExample(entry.slug);
      const metrics = definition.metrics ?? [];

      expect(
        metrics
          .filter((metric) => metric.expression === undefined)
          .map((metric) => metric.name),
      ).toEqual([]);
      // An expression that does not check has no body to compile.
      const bodies = metricBodiesOf(definition);
      expect(
        metrics
          .filter((_, index) => bodies[index] === "")
          .map((metric) => metric.name),
      ).toEqual([]);
    },
  );

  it("names, in an example's visualizers, no plugin but the ones its pages pass", async () => {
    const examples = await Promise.all(
      exampleCatalog.map((entry) => loadExample(entry.slug)),
    );
    const named = new Set(
      examples.flatMap(({ definition }) =>
        [definition, ...(definition.components ?? [])].flatMap((net) =>
          (net.visualizers ?? []).flatMap(({ plugin }) =>
            plugin === undefined ? [] : [plugin],
          ),
        ),
      ),
    );

    // The editor's plugins and the read-only page's both hold the plugin of
    // this id. A plugin that is not passed leaves its visualizers undrawn.
    expect([...named].filter((id) => id !== "hash.animated-scene")).toEqual([]);
  });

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
