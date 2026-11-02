/**
 * The agent's tools, SDK-neutral: a name, a description the model reads, a
 * zod schema for the input and the function. `claude-model.ts` wraps them
 * for the Anthropic tool runner; the scripted model in the tests calls
 * them directly. Every tool answers from the bundle, and the one that
 * changes anything only proposes.
 */

import { readFile } from "node:fs/promises";

import { z } from "zod";

import { viewToD2 } from "./view-d2";
import { viewSpecSchema, type ViewGraph } from "./view-spec";
import { resolveView, UnknownNodeError } from "./views";

import type { BundleReader } from "./bundle-reader";
import type { EditGuard, EditProposal } from "./edit-guard";

export interface AgentTool<Schema extends z.ZodType = z.ZodType> {
  name: string;
  description: string;
  inputSchema: Schema;
  // Method syntax on purpose: it lets a tool with a specific schema sit in an `AgentTool[]`.
  run(input: z.infer<Schema>): Promise<unknown>;
}

const tool = <Schema extends z.ZodType>(
  definition: AgentTool<Schema>,
): AgentTool<Schema> => definition;

/** What the chat draws for a `render_view` result; the model sees only `notes`. */
export interface RenderedView {
  graph: ViewGraph;
  /** D2 for the dev server to render; the browser can draw `graph` itself instead. */
  d2: string;
}

export interface ToolContext {
  bundle: BundleReader;
  guard: EditGuard | null;
  /** Receives a view to draw in the thread, beside the model's text. */
  onView?: (view: RenderedView) => void;
  /** Receives an edit for the author to accept or reject. */
  onProposal?: (proposal: EditProposal & { reason: string }) => string | void;
}

export const createTools = (context: ToolContext): AgentTool[] => {
  const { bundle } = context;
  const layerIds = bundle.model.layers.map((layer) => layer.id);

  const searchDocs = tool({
    name: "search_docs",
    description:
      "Search the documentation: every page cut into sections. Returns the best sections with their citation ids (`slug#heading`). Use the reader's words; prefixes and near misses match.",
    inputSchema: z.object({
      query: z.string().min(1),
      limit: z.number().int().positive().max(20).default(8),
    }),
    run: async ({ query, limit }) => bundle.search(query, limit),
  });

  const readPage = tool({
    name: "read_page",
    description:
      "Read one page of the documentation as plain text, section by section, each with its citation id. Pass `heading` (a heading slug) to read one section.",
    inputSchema: z.object({
      slug: z
        .string()
        .min(1)
        .describe(
          "A page slug from search results or the manifest, e.g. architecture/core/handle",
        ),
      heading: z.string().optional(),
    }),
    run: async ({ slug, heading }) => {
      const page = await bundle.readPage(slug, heading);
      return page === null
        ? { error: `no page has the slug ${slug}` }
        : {
            title: page.page.title,
            description: page.page.description,
            kind: page.page.kind,
            sections: page.sections,
          };
    },
  });

  const readModel = tool({
    name: "read_model",
    description:
      "Read the architecture model: a layer with its edges, an interface with its participants, the rules, or the edges between two layers (sub-layers included). Exact, from the checked model; prefer it over prose for any question about dependencies.",
    inputSchema: z.object({
      layer: z.string().optional().describe("A layer id"),
      interface: z
        .string()
        .optional()
        .describe("An interface id, e.g. iface:doc-handle"),
      rules: z.boolean().optional(),
      edgesBetween: z.object({ from: z.string(), to: z.string() }).optional(),
    }),
    run: async (input) => {
      const { model } = bundle;
      if (input.rules) {
        return model.rules;
      }
      if (input.layer !== undefined) {
        const layer = model.layers.find(
          (candidate) => candidate.id === input.layer,
        );
        if (layer === undefined) {
          return {
            error: `no layer ${input.layer}`,
            layers: layerIds
              .filter((id) => id.includes(input.layer ?? ""))
              .slice(0, 10),
          };
        }
        const { files: _files, prose: _prose, ...facts } = layer;
        return {
          ...facts,
          dependsOn: model.edges
            .filter((edge) => edge.from === layer.id)
            .map((edge) => ({
              to: edge.to,
              ...(edge.provenance === "imports"
                ? { imports: edge.fileDependencies, example: edge.examples[0] }
                : { protocol: edge.protocol }),
            })),
          dependedOnBy: model.edges
            .filter((edge) => edge.to === layer.id)
            .map((edge) => ({
              from: edge.from,
              ...(edge.provenance === "imports"
                ? { imports: edge.fileDependencies }
                : { protocol: edge.protocol }),
            })),
          interfaces: model.interfaces
            .filter((node) =>
              node.participants.some(
                (participant) => participant.node === layer.id,
              ),
            )
            .map((node) => node.id),
          page: `architecture/${layer.id.replace(/\./gu, "/")}`,
        };
      }
      if (input.interface !== undefined) {
        const id = input.interface.startsWith("iface:")
          ? input.interface
          : `iface:${input.interface}`;
        return (
          model.interfaces.find((candidate) => candidate.id === id) ?? {
            error: `no interface ${id}`,
            interfaces: model.interfaces.map((node) => node.id),
          }
        );
      }
      if (input.edgesBetween !== undefined) {
        const { from, to } = input.edgesBetween;
        const scoped = (id: string, scope: string): boolean =>
          id === scope || id.startsWith(`${scope}.`);
        return model.edges
          .filter((edge) => scoped(edge.from, from) && scoped(edge.to, to))
          .map((edge) =>
            edge.provenance === "imports"
              ? {
                  from: edge.from,
                  to: edge.to,
                  imports: edge.fileDependencies,
                  examples: edge.examples.slice(0, 3),
                }
              : { from: edge.from, to: edge.to, protocol: edge.protocol },
          );
      }
      return {
        layers: layerIds,
        interfaces: model.interfaces.map((node) => node.id),
        rules: model.rules.length,
      };
    },
  });

  const renderView = tool({
    name: "render_view",
    description:
      "Draw part of the architecture in the thread: the neighbourhood of a layer, the edges a rule forbids and allows, the shortest dependency paths between two layers, or an interface and its parties. Returns the facts the drawing shows; refer to them in the answer rather than describing the picture.",
    inputSchema: z.object({ view: viewSpecSchema }),
    run: async ({ view: spec }) => {
      try {
        const graph = resolveView(bundle.model, spec);
        context.onView?.({ graph, d2: viewToD2(graph) });
        return {
          drawn: graph.title,
          nodes: graph.nodes.length,
          edges: graph.edges.length,
          notes: graph.notes,
        };
      } catch (cause) {
        if (cause instanceof UnknownNodeError) {
          return { error: cause.message, suggestions: cause.suggestions };
        }
        throw cause;
      }
    },
  });

  const readSource = tool({
    name: "read_source",
    description:
      "Read a documentation source file as written: an .md or .mdx page, a README, or a source file whose annotation comments you want to change. Use it before propose_edit, whose `before` must match the file exactly.",
    inputSchema: z.object({
      path: z.string().min(1).describe("Repo-relative path"),
    }),
    run: async ({ path }) => {
      if (context.guard === null) {
        return {
          error: "source files are only readable under `archinaut dev`",
        };
      }
      const verdict = context.guard.check({ path, before: "", after: "" });
      if (!verdict.ok) {
        return { error: verdict.reason };
      }
      const contents = await readFile(verdict.absolutePath, "utf8").catch(
        () => null,
      );
      return contents === null
        ? { path, exists: false, contents: "" }
        : { path, exists: true, contents };
    },
  });

  const proposeEdit = tool({
    name: "propose_edit",
    description:
      "Propose a change to a documentation page, a README or an architecture annotation. The author sees the diff and decides; nothing is written by this call. Only .md and .mdx files, and comment lines in source files, may change. Pass the whole file before and after.",
    inputSchema: z.object({
      path: z.string().min(1).describe("Repo-relative path"),
      before: z.string(),
      after: z.string(),
      reason: z
        .string()
        .min(1)
        .describe("One sentence the author reads with the diff"),
    }),
    run: async (input) => {
      if (context.guard === null) {
        return {
          error:
            "edits are only possible under `archinaut dev`, on the machine that holds the files",
        };
      }
      const verdict = context.guard.check(input);
      if (!verdict.ok) {
        return { error: verdict.reason };
      }
      const id = context.onProposal?.(input);
      return {
        proposed: input.path,
        ...(typeof id === "string" ? { proposalId: id } : {}),
        status: "awaiting the author's decision",
      };
    },
  });

  return context.guard === null
    ? [searchDocs, readPage, readModel, renderView]
    : [searchDocs, readPage, readModel, renderView, readSource, proposeEdit];
};

export type AgentTools = ReturnType<typeof createTools>;
