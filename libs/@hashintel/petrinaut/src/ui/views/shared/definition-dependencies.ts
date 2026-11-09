/**
 * The dependency graph between a net's definitions: which places,
 * transitions, token types, differential equations and parameters each one
 * needs, and which need it. Arcs give the token-flow edges; the others are
 * read off the definitions themselves and the code they carry, so a parameter
 * named in a transition's rate links to that transition although no arc joins
 * them. Pure functions over the net, shared by the panels that list
 * definitions and by the canvas, which lights up what a selected definition
 * reaches.
 */

import type { ActiveNetDefinition } from "../../../react/state/active-net-context";
import type {
  InputArc,
  OutputArc,
  Transition,
} from "@hashintel/petrinaut-core";

/** The kinds of definition the dependency graph relates. */
export type DefinitionKind =
  | "place"
  | "transition"
  | "type"
  | "differentialEquation"
  | "parameter";

/**
 * Resolve an arc to the plain place it connects to, or `null` for component
 * port endpoints.
 */
export function arcPlaceId(arc: InputArc | OutputArc): string | null {
  if (arc.endpoint) {
    return arc.endpoint.kind === "place" ? arc.endpoint.placeId : null;
  }
  return arc.placeId ?? null;
}

function dedupe(ids: string[]): string[] {
  return [...new Set(ids)];
}

export function transitionInputPlaceIds(transition: Transition): string[] {
  return dedupe(
    transition.inputArcs
      .map(arcPlaceId)
      .filter((id): id is string => id !== null),
  );
}

export function transitionOutputPlaceIds(transition: Transition): string[] {
  return dedupe(
    transition.outputArcs
      .map(arcPlaceId)
      .filter((id): id is string => id !== null),
  );
}

/** A definition referenced as one end of a dependency edge. */
export type DefinitionRef = {
  type: DefinitionKind;
  id: string;
  name: string;
};

/**
 * What a definition depends on and what depends on it. Derived from a single edge
 * list, so the two directions are always consistent with each other.
 */
export type DefinitionConnections = {
  upstream: DefinitionRef[];
  downstream: DefinitionRef[];
};

export const noConnections = (): DefinitionConnections => ({
  upstream: [],
  downstream: [],
});

/** `dependent` needs `dependency` in order to be understood. */
type DependencyEdge = { dependency: DefinitionRef; dependent: DefinitionRef };

function isIdentifierChar(char: string | undefined): boolean {
  if (char === undefined) {
    return false;
  }
  return (
    (char >= "a" && char <= "z") ||
    (char >= "A" && char <= "Z") ||
    (char >= "0" && char <= "9") ||
    char === "_" ||
    char === "$"
  );
}

/**
 * Best-effort textual check for a parameter reference in user code: the
 * variable name must appear with no identifier character on either side, so
 * `rate` matches in `rate * 2` but not in `growth_rate` or `$rate`.
 */
function codeReferences(
  code: string | undefined,
  variableName: string,
): boolean {
  if (!code || !variableName) {
    return false;
  }
  for (
    let at = code.indexOf(variableName);
    at !== -1;
    at = code.indexOf(variableName, at + 1)
  ) {
    if (
      !isIdentifierChar(code[at - 1]) &&
      !isIdentifierChar(code[at + variableName.length])
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Every dependency relationship between a net's definitions:
 *
 * - a transition depends on its input places, and its output places depend
 *   on it (so token flow reads left-to-right through the gutters);
 * - a place depends on its token type, its differential equation, and any
 *   parameter its visualizer references;
 * - a differential equation depends on its token type and the parameters its
 *   code references;
 * - a transition depends on the parameters its lambda or kernel references.
 *
 * Types and parameters are pure declarations, so they never have upstream
 * edges of their own.
 */
function buildDependencyEdges(net: ActiveNetDefinition): DependencyEdge[] {
  const placeRefs = new Map<string, DefinitionRef>(
    net.places.map((place) => [
      place.id,
      { type: "place", id: place.id, name: place.name || place.id },
    ]),
  );
  const typeRefs = new Map<string, DefinitionRef>(
    net.types.map((color) => [
      color.id,
      { type: "type", id: color.id, name: color.name || color.id },
    ]),
  );
  const equationRefs = new Map<string, DefinitionRef>(
    net.differentialEquations.map((equation) => [
      equation.id,
      {
        type: "differentialEquation",
        id: equation.id,
        name: equation.name || equation.id,
      },
    ]),
  );

  const edges: DependencyEdge[] = [];
  const seen = new Set<string>();

  const add = (
    dependency: DefinitionRef | undefined,
    dependent: DefinitionRef | undefined,
  ) => {
    if (
      dependency === undefined ||
      dependent === undefined ||
      dependency.id === dependent.id
    ) {
      return;
    }
    // Direction matters: a place that is both input and output of the same
    // transition legitimately produces one edge each way.
    const key = `${dependency.id} ${dependent.id}`;
    if (seen.has(key)) {
      return;
    }
    seen.add(key);
    edges.push({ dependency, dependent });
  };

  const parameterRefs = net.parameters.map((parameter) => ({
    parameter,
    ref: {
      type: "parameter" as const,
      id: parameter.id,
      name: parameter.name || parameter.id,
    },
  }));

  const addParameterEdges = (
    dependent: DefinitionRef,
    ...code: (string | undefined)[]
  ) => {
    for (const { parameter, ref } of parameterRefs) {
      if (
        code.some((snippet) => codeReferences(snippet, parameter.variableName))
      ) {
        add(ref, dependent);
      }
    }
  };

  for (const place of net.places) {
    const dependent = placeRefs.get(place.id)!;
    if (place.colorId !== null) {
      add(typeRefs.get(place.colorId), dependent);
    }
    if (place.differentialEquationId !== null) {
      add(equationRefs.get(place.differentialEquationId), dependent);
    }
    addParameterEdges(dependent, place.visualizerCode);
  }

  for (const transition of net.transitions) {
    const transitionRef: DefinitionRef = {
      type: "transition",
      id: transition.id,
      name: transition.name || transition.id,
    };
    for (const placeId of transitionInputPlaceIds(transition)) {
      add(placeRefs.get(placeId), transitionRef);
    }
    for (const placeId of transitionOutputPlaceIds(transition)) {
      add(transitionRef, placeRefs.get(placeId));
    }
    addParameterEdges(
      transitionRef,
      transition.lambdaCode,
      transition.transitionKernelCode,
    );
  }

  for (const equation of net.differentialEquations) {
    const dependent = equationRefs.get(equation.id)!;
    if (equation.colorId !== null) {
      add(typeRefs.get(equation.colorId), dependent);
    }
    addParameterEdges(dependent, equation.code);
  }

  return edges;
}

/**
 * Upstream/downstream connections for every definition in the net, keyed by
 * id. Built once per net so every panel and the canvas read the same graph.
 */
export function buildConnectionIndex(
  net: ActiveNetDefinition,
): Map<string, DefinitionConnections> {
  const index = new Map<string, DefinitionConnections>();

  const entryFor = (id: string): DefinitionConnections => {
    const existing = index.get(id);
    if (existing !== undefined) {
      return existing;
    }
    const created = noConnections();
    index.set(id, created);
    return created;
  };

  for (const { dependency, dependent } of buildDependencyEdges(net)) {
    entryFor(dependent.id).upstream.push(dependency);
    entryFor(dependency.id).downstream.push(dependent);
  }

  return index;
}

/**
 * The selected node's immediate neighbourhood, restricted to the net's own
 * nodes (places and transitions) and split by direction.
 *
 * A neighbour that is reachable both ways — a place that is an input *and* an
 * output of the same transition, for instance — is a cycle through the centre
 * and lands in `bidirectional` rather than being drawn twice.
 */
export type NodeNeighbourhood = {
  dependencies: DefinitionRef[];
  dependents: DefinitionRef[];
  bidirectional: DefinitionRef[];
};

const isNetNode = (ref: DefinitionRef): boolean =>
  ref.type === "place" || ref.type === "transition";

/** Deduplicate refs by id, keeping first occurrence order. */
const uniqueRefs = (refs: DefinitionRef[]): DefinitionRef[] => {
  const byId = new Map<string, DefinitionRef>();
  for (const ref of refs) {
    if (!byId.has(ref.id)) {
      byId.set(ref.id, ref);
    }
  }
  return [...byId.values()];
};

export function buildNodeNeighbourhood(
  connections: DefinitionConnections,
): NodeNeighbourhood {
  const upstream = uniqueRefs(connections.upstream.filter(isNetNode));
  const downstream = uniqueRefs(connections.downstream.filter(isNetNode));

  const upstreamIds = new Set(upstream.map(({ id }) => id));
  const downstreamIds = new Set(downstream.map(({ id }) => id));

  return {
    dependencies: upstream.filter(({ id }) => !downstreamIds.has(id)),
    dependents: downstream.filter(({ id }) => !upstreamIds.has(id)),
    bidirectional: upstream.filter(({ id }) => downstreamIds.has(id)),
  };
}

/**
 * How much depends on a definition: `direct` counts its immediate dependents,
 * `transitive` counts everything reachable downstream from it (itself
 * excluded, so a cell inside a cycle doesn't count itself).
 */
export type DependentCount = { direct: number; transitive: number };

/**
 * Dependent counts for every definition in the index. Cycles are handled by visiting
 * each node at most once per traversal, so a loop contributes its members
 * rather than looping forever.
 */
export function buildDependentCounts(
  index: Map<string, DefinitionConnections>,
): Map<string, DependentCount> {
  const counts = new Map<string, DependentCount>();

  for (const [id, connections] of index) {
    const reached = new Set<string>();
    const queue = connections.downstream.map((ref) => ref.id);

    for (let head = 0; head < queue.length; head++) {
      const next = queue[head]!;
      if (next === id || reached.has(next)) {
        continue;
      }
      reached.add(next);
      for (const ref of index.get(next)?.downstream ?? []) {
        queue.push(ref.id);
      }
    }

    counts.set(id, {
      direct: connections.downstream.length,
      transitive: reached.size,
    });
  }

  return counts;
}
