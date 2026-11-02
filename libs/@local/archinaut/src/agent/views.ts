/**
 * From a view spec to the graph it names, over the architecture model. Pure
 * functions, so the dev server and the browser can both run them on the
 * same `architecture.json`.
 */

import { interfaceSlug, layerSlug } from "../bundle/shared/page-paths";
import {
  isDeclaredEdge,
  isImportEdge,
  type ArchitectureModel,
  type Edge,
} from "../model";
import { withinScope } from "../pipeline/check";

import type { ViewEdge, ViewGraph, ViewNode, ViewSpec } from "./view-spec";

export class UnknownNodeError extends Error {
  constructor(
    readonly id: string,
    readonly suggestions: string[],
  ) {
    super(
      suggestions.length === 0
        ? `no layer or interface is called \`${id}\``
        : `no layer or interface is called \`${id}\`; did you mean ${suggestions.map((candidate) => `\`${candidate}\``).join(", ")}?`,
    );
  }
}

/** Candidates sharing the id's last segment, the way a model misremembers an id. */
const suggest = (candidates: string[], id: string): string[] => {
  const last = (id.toLowerCase().split(/[.:/]/u).pop() ?? id).trim();
  return last === ""
    ? []
    : candidates
        .filter((candidate) => candidate.toLowerCase().includes(last))
        .slice(0, 5);
};

const interfaceId = (id: string): string =>
  id.startsWith("iface:") ? id : `iface:${id}`;

export const layerNode = (
  model: ArchitectureModel,
  id: string,
  emphasis: ViewNode["emphasis"] = "plain",
): ViewNode => {
  const layer = model.layers.find((candidate) => candidate.id === id);
  if (layer === undefined) {
    throw new UnknownNodeError(
      id,
      suggest(
        model.layers.map((candidate) => candidate.id),
        id,
      ),
    );
  }
  return {
    id,
    kind: "layer",
    label: layer.name,
    summary: layer.role,
    emphasis,
    pageSlug: layerSlug(id),
  };
};

const anyNode = (
  model: ArchitectureModel,
  id: string,
  emphasis: ViewNode["emphasis"] = "plain",
): ViewNode => {
  if (id.startsWith("iface:")) {
    const node = model.interfaces.find((candidate) => candidate.id === id);
    if (node === undefined) {
      throw new UnknownNodeError(id, []);
    }
    return {
      id,
      kind: "interface",
      label: node.name,
      summary: node.summary,
      emphasis,
      pageSlug: interfaceSlug(id),
    };
  }
  if (id.startsWith("external:")) {
    const node = model.externals.find((candidate) => candidate.id === id);
    return {
      id,
      kind: "external",
      label: node?.name ?? id,
      summary: node?.summary ?? "outside the codebase",
      emphasis,
      pageSlug: null,
    };
  }
  return layerNode(model, id, emphasis);
};

const edgeOf = (edge: Edge): ViewEdge =>
  isImportEdge(edge)
    ? {
        from: edge.from,
        to: edge.to,
        kind: "imports",
        weight: edge.fileDependencies,
        label: null,
      }
    : {
        from: edge.from,
        to: edge.to,
        kind: "declared",
        weight: 1,
        label: edge.protocol,
      };

const plural = (count: number, noun: string): string =>
  `${count} ${noun}${count === 1 ? "" : "s"}`;

const neighbourhoodView = (
  model: ArchitectureModel,
  spec: Extract<ViewSpec, { kind: "neighbourhood" }>,
): ViewGraph => {
  const focus = layerNode(model, spec.focus, "focus");
  const incident = model.edges.filter(
    (edge) =>
      edge.from !== edge.to &&
      ((spec.direction !== "in" && edge.from === spec.focus) ||
        (spec.direction !== "out" && edge.to === spec.focus)),
  );
  const weightOf = (edge: Edge): number =>
    isImportEdge(edge) ? edge.fileDependencies : 0;
  const otherOf = (edge: Edge): string =>
    edge.from === spec.focus ? edge.to : edge.from;
  const byNeighbour = new Map<string, Edge[]>();
  for (const edge of incident) {
    byNeighbour.set(otherOf(edge), [
      ...(byNeighbour.get(otherOf(edge)) ?? []),
      edge,
    ]);
  }
  const ranked = [...byNeighbour.entries()].sort(
    ([leftId, left], [rightId, right]) =>
      right.reduce((sum, edge) => sum + weightOf(edge), 0) -
        left.reduce((sum, edge) => sum + weightOf(edge), 0) ||
      leftId.localeCompare(rightId),
  );
  // Declared edges are hand-written and few; they always stay in the drawing.
  const kept = ranked.filter(
    ([, edges], position) =>
      position < spec.limit || edges.some(isDeclaredEdge),
  );
  const elided = ranked.filter(
    ([id]) => !kept.some(([keptId]) => keptId === id),
  );
  const nodes = [focus, ...kept.map(([id]) => layerNode(model, id))];
  const edges = kept.flatMap(([, list]) => list.map(edgeOf));
  const notes = [
    `${spec.focus} has ${plural(byNeighbour.size, "neighbour")} over ${plural(incident.length, "edge")}.`,
  ];
  if (elided.length > 0) {
    const out = elided
      .flatMap(([, list]) => list)
      .filter((edge) => edge.from === spec.focus);
    const inward = elided
      .flatMap(([, list]) => list)
      .filter((edge) => edge.to === spec.focus);
    nodes.push({
      id: "elided",
      kind: "layer",
      label: `+${plural(elided.length, "further layer")}`,
      summary: elided.map(([id]) => id).join(", "),
      emphasis: "elided",
      pageSlug: null,
    });
    if (out.length > 0) {
      edges.push({
        from: spec.focus,
        to: "elided",
        kind: "imports",
        weight: out.reduce((sum, edge) => sum + weightOf(edge), 0),
        label: null,
      });
    }
    if (inward.length > 0) {
      edges.push({
        from: "elided",
        to: spec.focus,
        kind: "imports",
        weight: inward.reduce((sum, edge) => sum + weightOf(edge), 0),
        label: null,
      });
    }
    notes.push(`Elided: ${elided.map(([id]) => id).join(", ")}.`);
  }
  return { title: `Around ${spec.focus}`, spec, nodes, edges, notes };
};

const ruleView = (
  model: ArchitectureModel,
  spec: Extract<ViewSpec, { kind: "rule" }>,
): ViewGraph => {
  const from = layerNode(model, spec.from, "focus");
  const to = layerNode(model, spec.to, "focus");
  const violations = model.edges.filter(
    (edge) =>
      withinScope(edge.from, spec.from) && withinScope(edge.to, spec.to),
  );
  const allowed = model.edges.filter(
    (edge) =>
      withinScope(edge.from, spec.to) && withinScope(edge.to, spec.from),
  );
  const nodes = new Map<string, ViewNode>([
    [from.id, from],
    [to.id, to],
  ]);
  const edges: ViewEdge[] = violations.map((edge) => {
    nodes.set(
      edge.from,
      nodes.get(edge.from) ?? layerNode(model, edge.from, "party"),
    );
    nodes.set(
      edge.to,
      nodes.get(edge.to) ?? layerNode(model, edge.to, "party"),
    );
    return { ...edgeOf(edge), kind: "violation" };
  });
  const allowedWeight = allowed.reduce(
    (sum, edge) => sum + (isImportEdge(edge) ? edge.fileDependencies : 1),
    0,
  );
  if (allowed.length > 0) {
    edges.push({
      from: spec.to,
      to: spec.from,
      kind: "imports",
      weight: allowedWeight,
      label: `${plural(allowed.length, "edge")} this way, as the rule allows`,
    });
  }
  const rule = model.rules.find(
    (candidate) => candidate.from === spec.from && candidate.to === spec.to,
  );
  const notes = [
    rule === undefined
      ? `No configured rule forbids ${spec.from} → ${spec.to}; this is the hypothetical check.`
      : `Rule: \`${spec.from}\` must not depend on \`${spec.to}\` (${rule.reason}).`,
    violations.length === 0
      ? `It holds: no edge runs from ${spec.from} or its sub-layers into ${spec.to} or its sub-layers.`
      : `Violated by ${plural(violations.length, "edge")}: ${violations.map((edge) => `${edge.from} → ${edge.to}`).join(", ")}.`,
    `${plural(allowed.length, "edge")} run the other way (${allowedWeight} file dependencies).`,
  ];
  return {
    title: `${spec.from} must not depend on ${spec.to}`,
    spec,
    nodes: [...nodes.values()],
    edges,
    notes,
  };
};

const pathView = (
  model: ArchitectureModel,
  spec: Extract<ViewSpec, { kind: "path" }>,
): ViewGraph => {
  layerNode(model, spec.from);
  layerNode(model, spec.to);
  const starts = model.layers
    .map((layer) => layer.id)
    .filter((id) => withinScope(id, spec.from));
  const isTarget = (id: string): boolean => withinScope(id, spec.to);
  const out = new Map<string, Edge[]>();
  for (const edge of model.edges) {
    out.set(edge.from, [...(out.get(edge.from) ?? []), edge]);
  }
  // Breadth first from every start at once, remembering every shortest predecessor.
  const distance = new Map<string, number>(starts.map((id) => [id, 0]));
  const predecessors = new Map<string, Edge[]>();
  const queue = [...starts];
  let reached: string[] = [];
  while (queue.length > 0 && reached.length === 0) {
    const frontier = queue.splice(0, queue.length);
    for (const id of frontier) {
      for (const edge of out.get(id) ?? []) {
        const known = distance.get(edge.to);
        const next = (distance.get(id) ?? 0) + 1;
        if (known === undefined) {
          distance.set(edge.to, next);
          predecessors.set(edge.to, [edge]);
          queue.push(edge.to);
        } else if (known === next) {
          predecessors.set(edge.to, [
            ...(predecessors.get(edge.to) ?? []),
            edge,
          ]);
        }
      }
    }
    reached = frontier
      .flatMap((id) => (out.get(id) ?? []).map((edge) => edge.to))
      .filter(isTarget);
    reached = [...new Set(reached)].filter((id) => !starts.includes(id));
  }
  const paths: Edge[][] = [];
  const walk = (id: string, tail: Edge[]): void => {
    if (paths.length >= spec.limit) {
      return;
    }
    const back = predecessors.get(id) ?? [];
    if (back.length === 0 || starts.includes(id)) {
      paths.push(tail);
      return;
    }
    for (const edge of back) {
      walk(edge.from, [edge, ...tail]);
    }
  };
  for (const id of reached.sort()) {
    walk(id, []);
  }
  const nodes = new Map<string, ViewNode>();
  const edges = new Map<string, ViewEdge>();
  for (const path of paths) {
    for (const edge of path) {
      nodes.set(
        edge.from,
        layerNode(
          model,
          edge.from,
          withinScope(edge.from, spec.from) ? "focus" : "party",
        ),
      );
      nodes.set(
        edge.to,
        layerNode(model, edge.to, isTarget(edge.to) ? "focus" : "party"),
      );
      edges.set(`${edge.from}>${edge.to}`, edgeOf(edge));
    }
  }
  const notes =
    paths.length === 0
      ? [
          `Nothing under ${spec.from} reaches ${spec.to}: no dependency path exists. Sub-layers count as starts and targets; containment is not a hop.`,
        ]
      : [
          `${plural(paths.length, "shortest path")} of ${paths[0]?.length ?? 0} ${paths[0]?.length === 1 ? "hop" : "hops"}${paths.length >= spec.limit ? " (more exist)" : ""}.`,
          ...paths.map((path) =>
            [path[0]?.from, ...path.map((edge) => edge.to)].join(" → "),
          ),
        ];
  return {
    title: `From ${spec.from} to ${spec.to}`,
    spec,
    nodes: [...nodes.values()],
    edges: [...edges.values()],
    notes,
  };
};

const interfaceView = (
  model: ArchitectureModel,
  spec: Extract<ViewSpec, { kind: "interface" }>,
): ViewGraph => {
  const id = interfaceId(spec.id);
  const node = model.interfaces.find((candidate) => candidate.id === id);
  if (node === undefined) {
    throw new UnknownNodeError(
      id,
      suggest(
        model.interfaces.map((candidate) => candidate.id),
        id,
      ),
    );
  }
  const nodes = [anyNode(model, id, "focus")];
  const edges: ViewEdge[] = [];
  for (const participant of node.participants) {
    nodes.push({
      ...anyNode(model, participant.node, "party"),
      role: participant.role,
    });
    edges.push({
      from: participant.node,
      to: id,
      kind: "spoke",
      weight: 1,
      label: `${participant.role} (${participant.provenance})`,
    });
  }
  const byRole = new Map<string, string[]>();
  for (const participant of node.participants) {
    byRole.set(participant.role, [
      ...(byRole.get(participant.role) ?? []),
      participant.node,
    ]);
  }
  return {
    title: `${node.name} and its parties`,
    spec,
    nodes,
    edges,
    notes: [
      `${node.name} (${node.transport}) is defined by ${node.definedBy} in ${node.declaredIn}.`,
      ...[...byRole.entries()].map(
        ([role, ids]) => `${role}: ${ids.join(", ")}.`,
      ),
    ],
  };
};

const resolveViewRaw = (
  model: ArchitectureModel,
  spec: ViewSpec,
): ViewGraph => {
  switch (spec.kind) {
    case "neighbourhood":
      return neighbourhoodView(model, spec);
    case "rule":
      return ruleView(model, spec);
    case "path":
      return pathView(model, spec);
    case "interface":
      return interfaceView(model, spec);
  }
};

/** Two layers with the same last segment get their parent's too, so `runtime` is never twice on one drawing. */
const disambiguated = (graph: ViewGraph): ViewGraph => {
  const seen = new Map<string, number>();
  for (const node of graph.nodes) {
    seen.set(node.label, (seen.get(node.label) ?? 0) + 1);
  }
  return {
    ...graph,
    nodes: graph.nodes.map((node) =>
      node.kind === "layer" &&
      (seen.get(node.label) ?? 0) > 1 &&
      node.id.includes(".")
        ? { ...node, label: node.id.split(".").slice(-2).join(".") }
        : node,
    ),
  };
};

export const resolveView = (
  model: ArchitectureModel,
  spec: ViewSpec,
): ViewGraph => disambiguated(resolveViewRaw(model, spec));
