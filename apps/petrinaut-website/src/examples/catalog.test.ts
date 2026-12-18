import { existsSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

import { compileScenario } from "@hashintel/petrinaut-core";

import {
  exampleCatalog,
  exampleSlugs,
  loadExample,
  loadExampleRuntime,
  type ExampleCatalogEntry,
} from "./catalog";

const publicFolder = fileURLToPath(new URL("../../public", import.meta.url));

/** A `.glb` file named by a path of this site, and not by a full URL. */
const sitePathOfModel = /(?<![\w.:/])\/[\w/-]+\.glb/g;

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

  it("serves every model an example's scenes name by a path of the site", async () => {
    const examples = await Promise.all(
      exampleCatalog.map((entry) => loadExample(entry.slug)),
    );
    const paths = new Set(
      examples.flatMap(
        ({ definition }) =>
          JSON.stringify(definition).match(sitePathOfModel) ?? [],
      ),
    );

    expect(paths.size).toBeGreaterThan(0);
    for (const path of paths) {
      expect(existsSync(join(publicFolder, path)), path).toBe(true);
    }
  });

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
    expect([...named]).toEqual(["hash.animated-scene"]);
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
