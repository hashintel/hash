/**
 * The views the agent asks the site to draw: a sub-graph around one layer,
 * the edges a rule governs, a dependency path, an interface and its
 * parties. The model emits a spec; `resolveView` turns it into a graph
 * that the site draws with its own renderers (D2 on the dev server, the
 * map's canvas in the browser), so the model never draws anything itself.
 */

import { z } from "zod";

import type { Participant } from "../model";

export const viewSpecSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("neighbourhood"),
    focus: z.string().min(1).describe("A layer id, e.g. core.simulation"),
    direction: z.enum(["both", "out", "in"]).default("both"),
    /** Neighbours drawn before the rest collapse into one summary node. */
    limit: z.number().int().positive().max(24).default(12),
  }),
  z.object({
    kind: z.literal("rule"),
    from: z.string().min(1).describe("The layer the rule forbids depending"),
    to: z.string().min(1).describe("The layer it must not depend on"),
  }),
  z.object({
    kind: z.literal("path"),
    from: z.string().min(1).describe("A layer id; its sub-layers count too"),
    to: z.string().min(1).describe("A layer id; its sub-layers count too"),
    /** How many shortest paths to draw. */
    limit: z.number().int().positive().max(5).default(3),
  }),
  z.object({
    kind: z.literal("interface"),
    id: z.string().min(1).describe("`iface:doc-handle`, or just `doc-handle`"),
  }),
]);

export type ViewSpec = z.infer<typeof viewSpecSchema>;
export type ViewSpecInput = z.input<typeof viewSpecSchema>;

export type ViewNodeKind = "layer" | "interface" | "external";

export interface ViewNode {
  id: string;
  kind: ViewNodeKind;
  label: string;
  summary: string;
  /** What the drawing stresses: the subject, a party to it, a bystander, or a summary of what was left out. */
  emphasis: "focus" | "party" | "plain" | "elided";
  /** The page the node opens, or null for a node without one. */
  pageSlug: string | null;
  /** A participant's role, on an interface view. */
  role?: Participant["role"];
}

export interface ViewEdge {
  from: string;
  to: string;
  kind: "imports" | "declared" | "spoke" | "violation";
  weight: number;
  label: string | null;
}

export interface ViewGraph {
  title: string;
  spec: ViewSpec;
  nodes: ViewNode[];
  edges: ViewEdge[];
  /** Facts the drawing cannot carry, for the answer: counts, what was elided, whether a rule holds. */
  notes: string[];
}
