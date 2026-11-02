import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { buildManifest } from "../bundle/outputs";
import { buildSearchIndex } from "../bundle/search";
import { openBundle } from "./bundle-reader";
import { createEditGuard } from "./edit-guard";
import { fixtureModel } from "./fixture";
import { citationsOf, runAgent, type AgentModel } from "./run";
import { createTools, type AgentTool, type RenderedView } from "./tools";

import type { BundlePage } from "../bundle/shared/bundle-page";

const pages: BundlePage[] = [
  {
    path: "pages/architecture/core/handle.mdx",
    slug: "architecture/core/handle",
    title: "handle",
    description: "The document handle",
    kind: "generated",
    order: 1,
    contents: "---\ntitle: handle\n---\n\nThe document handle.\n\n## Host integration\n\nA host implements the handle over its own store and the editor never sees storage.\n",
  },
  {
    path: "pages/maintaining/declaring-layers.mdx",
    slug: "maintaining/declaring-layers",
    title: "Declaring layers",
    description: "How to declare a layer",
    kind: "authored",
    order: 2,
    contents: "---\ntitle: Declaring layers\n---\n\n## With a README\n\nPut `layer` and `role` in the README frontmatter.\n",
  },
];

const writeBundle = async (): Promise<string> => {
  const root = await mkdtemp(join(tmpdir(), "archinaut-agent-"));
  await writeFile(join(root, "manifest.json"), JSON.stringify(buildManifest({ generator: "test", pages })));
  await writeFile(join(root, "architecture.json"), JSON.stringify(fixtureModel));
  await writeFile(join(root, "search.json"), JSON.stringify(buildSearchIndex(pages)));
  for (const page of pages) {
    await mkdir(join(root, page.path, ".."), { recursive: true });
    await writeFile(join(root, page.path), page.contents);
  }
  return root;
};

/** Plays the turns a model would: search, read the hit, draw, answer with citations. */
const scripted: AgentModel = {
  next: async (_question, results) => {
    switch (results.length) {
      case 0:
        return { kind: "tools", calls: [{ id: "1", name: "search_docs", input: { query: "host implements handle" } }] };
      case 1: {
        const hits = results[0]?.output as { id: string; slug: string }[];
        return {
          kind: "tools",
          calls: [
            { id: "2", name: "read_page", input: { slug: hits[0]?.slug } },
            { id: "3", name: "render_view", input: { kind: "interface", id: "doc-handle" } },
          ],
        };
      }
      default:
        return {
          kind: "answer",
          text: "Hosts implement the handle over their own store [architecture/core/handle#host-integration]; the interface's parties are the core handle, react and host apps [architecture/interfaces/doc-handle].",
        };
    }
  },
};

describe("the agent loop over a bundle", () => {
  it("searches, reads the matching section, draws a view and cites", async () => {
    const bundle = await openBundle(await writeBundle());
    const views: RenderedView[] = [];
    const tools = createTools({ bundle, guard: null, onView: (view) => views.push(view) });
    const events = await runAgent({ model: scripted, tools, question: "Who implements the doc handle?" });

    const search = events.find((event) => event.type === "tool-result" && event.name === "search_docs");
    expect(search?.type === "tool-result" && (search.output as { id: string }[])[0]?.id).toBe("architecture/core/handle#host-integration");

    const read = events.find((event) => event.type === "tool-result" && event.name === "read_page");
    expect(read?.type === "tool-result" && (read.output as { sections: { id: string }[] }).sections.map((section) => section.id)).toEqual([
      "architecture/core/handle",
      "architecture/core/handle#host-integration",
    ]);

    expect(views).toHaveLength(1);
    expect(views[0]?.graph.title).toBe("DocHandle and its parties");
    expect(views[0]?.d2).toContain("external_host_apps -> iface_doc_handle");

    const answer = events.at(-1);
    expect(answer?.type === "answer" && answer.citations).toEqual([
      "architecture/core/handle#host-integration",
      "architecture/interfaces/doc-handle",
    ]);
    // The tool set has no edit tool without a guard: the static site cannot write.
    expect(tools.map((tool) => tool.name)).not.toContain("propose_edit");
  });

  it("only offers edits with a guard, and refuses what the guard refuses", async () => {
    const bundle = await openBundle(await writeBundle());
    const proposals: unknown[] = [];
    const guard = createEditGuard({ root: "/repo", allowedDirectories: ["libs/pkg"] });
    const tools = createTools({ bundle, guard, onProposal: (proposal) => proposals.push(proposal) });
    const propose = tools.find((tool) => tool.name === "propose_edit") as AgentTool | undefined;
    expect(propose).toBeDefined();
    const refused = await propose?.run({ path: "libs/pkg/src/x.ts", before: "const a = 1;", after: "const a = 2;", reason: "r" });
    expect(refused).toMatchObject({ error: expect.stringContaining("only comment lines") });
    const accepted = await propose?.run({ path: "libs/pkg/src/README.md", before: "", after: "# x", reason: "r" });
    expect(accepted).toMatchObject({ proposed: "libs/pkg/src/README.md" });
    expect(proposals).toHaveLength(1);
  });

  it("reads citations out of an answer", () => {
    expect(citationsOf("See [architecture/core] and [maintaining/declaring-layers#with-a-readme], not [x y].")).toEqual([
      "architecture/core",
      "maintaining/declaring-layers#with-a-readme",
    ]);
  });
});
