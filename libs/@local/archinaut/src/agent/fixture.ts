/** A small model the agent tests share: three roots, one rule, one interface. */

import type { ArchitectureModel, Layer } from "../model";

const layer = (
  id: string,
  role: string,
  extra: Partial<Layer> = {},
): Layer => ({
  id,
  name: id.split(".").pop() ?? id,
  parent: id.includes(".") ? id.slice(0, id.lastIndexOf(".")) : null,
  package: id.startsWith("website") ? "@apps/site" : "@lib/pkg",
  role,
  declaredIn: `libs/pkg/src/${id.replace(/\./gu, "/")}/README.md`,
  prose: null,
  references: [],
  pages: [],
  diagrams: [],
  files: [],
  fileCount: 3,
  lineCount: 100,
  tags: [],
  audience: ["contributor"],
  ...extra,
});

const imports = (from: string, to: string, count: number) => ({
  from,
  to,
  crossesPackage: from.split(".")[0] !== to.split(".")[0],
  provenance: "imports" as const,
  fileDependencies: count,
  examples: [{ from: `${from}/a.ts`, to: `${to}/b.ts` }],
});

export const fixtureModel: ArchitectureModel = {
  version: 3,
  packages: [
    {
      name: "@lib/pkg",
      path: "libs/pkg",
      description: "the library",
      language: "typescript",
      sourceDirectory: "src",
    },
  ],
  layers: [
    layer("core", "The headless engine"),
    layer("core.handle", "The document handle"),
    layer("core.simulation", "Steps a net"),
    layer("react", "State providers"),
    layer("react.simulation", "Simulation provider"),
    layer("ui", "The editor components"),
    layer("ui.views", "Views"),
    layer("website", "The demo site"),
  ],
  edges: [
    imports("core.simulation", "core", 2),
    imports("react.simulation", "core.simulation", 4),
    imports("react", "core.handle", 3),
    imports("ui.views", "react.simulation", 5),
    imports("ui.views", "core.handle", 1),
    imports("website", "ui", 6),
    {
      from: "core.simulation",
      to: "website",
      crossesPackage: true,
      provenance: "declared",
      protocol: "postMessage",
      declaredIn: "libs/pkg/src/core/simulation/worker.ts",
      line: 3,
    },
  ],
  interfaces: [
    {
      id: "iface:doc-handle",
      name: "DocHandle",
      summary: "How the editor reads and writes a document.",
      transport: "call",
      declaredIn: "libs/pkg/src/core/handle/types.ts",
      definedBy: "core.handle",
      participants: [
        {
          node: "core.handle",
          role: "defines",
          provenance: "type-ref",
          evidence: "libs/pkg/src/core/handle/types.ts",
        },
        {
          node: "react",
          role: "consumes",
          provenance: "type-ref",
          evidence: "libs/pkg/src/react/a.ts",
        },
        {
          node: "external:host-apps",
          role: "implements",
          provenance: "declared",
          evidence: "archinaut.config.ts",
        },
      ],
      tags: [],
      audience: ["integrator"],
    },
  ],
  externals: [
    {
      id: "external:host-apps",
      name: "Host applications",
      summary: "Apps that embed the editor.",
      tags: [],
      audience: ["integrator"],
    },
  ],
  tags: [],
  rules: [
    { from: "core", to: "react", reason: "the core ships without React" },
  ],
};

/** The fixture model as a bundle on disk, with two pages, for the reader, the loop and the server. */
export const writeFixtureBundle = async (): Promise<string> => {
  const { mkdtemp, mkdir, writeFile } = await import("node:fs/promises");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const { buildManifest } = await import("../bundle/outputs");
  const { buildSearchIndex } = await import("../bundle/search");
  const pages = [
    {
      path: "pages/architecture/core/handle.mdx",
      slug: "architecture/core/handle",
      title: "handle",
      description: "The document handle",
      kind: "generated" as const,
      order: 1,
      contents:
        "---\ntitle: handle\n---\n\nThe document handle.\n\n## Host integration\n\nA host implements the handle over its own store and the editor never sees storage.\n",
    },
    {
      path: "pages/maintaining/declaring-layers.mdx",
      slug: "maintaining/declaring-layers",
      title: "Declaring layers",
      description: "How to declare a layer",
      kind: "authored" as const,
      order: 2,
      contents:
        "---\ntitle: Declaring layers\n---\n\n## With a README\n\nPut `layer` and `role` in the README frontmatter.\n",
    },
  ];
  const root = await mkdtemp(join(tmpdir(), "archinaut-agent-"));
  await writeFile(
    join(root, "manifest.json"),
    JSON.stringify(buildManifest({ generator: "test", pages })),
  );
  await writeFile(
    join(root, "architecture.json"),
    JSON.stringify(fixtureModel),
  );
  await writeFile(
    join(root, "architecture.md"),
    "# Fixture architecture\n\n- core.handle: The document handle\n",
  );
  await writeFile(
    join(root, "search.json"),
    JSON.stringify(buildSearchIndex(pages)),
  );
  for (const page of pages) {
    await mkdir(join(root, page.path, ".."), { recursive: true });
    await writeFile(join(root, page.path), page.contents);
  }
  return root;
};
