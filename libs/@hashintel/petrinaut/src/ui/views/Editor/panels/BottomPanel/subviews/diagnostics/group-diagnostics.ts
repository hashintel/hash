import { parseDocumentUri } from "@hashintel/petrinaut-core";

import { severityOfDiagnostic } from "../../../../shared/diagnostic-severity";

import type { SeverityCounts } from "./severity-counts";
import type { Diagnostic, SelectionItemType } from "@hashintel/petrinaut-core";

type NamedEntity = { id: string; name: string };

/**
 * What the grouping reads of a net: the entities that own code. Metrics and
 * constraints belong to the document, so a net that is not its root has none.
 */
interface CodeOwners {
  transitions: readonly NamedEntity[];
  differentialEquations: readonly NamedEntity[];
  places: readonly NamedEntity[];
  visualizers?: readonly NamedEntity[];
  metrics?: readonly NamedEntity[];
  constraints?: readonly NamedEntity[];
}

type CodeItemType = NonNullable<
  ReturnType<typeof parseDocumentUri>
>["itemType"];

/** The entity that owns each kind of code document, and the part of it the code is. */
const ownerOf = {
  "transition-lambda": {
    entityType: "transition",
    collection: "transitions",
    entityLabel: "Transition",
    part: "Lambda",
  },
  "transition-kernel": {
    entityType: "transition",
    collection: "transitions",
    entityLabel: "Transition",
    part: "Kernel",
  },
  "differential-equation": {
    entityType: "differentialEquation",
    collection: "differentialEquations",
    entityLabel: "Differential Equation",
    part: null,
  },
  "place-visualizer": {
    entityType: "place",
    collection: "places",
    entityLabel: "Place",
    part: "Visualizer",
  },
  "net-visualizer": {
    entityType: "visualizer",
    collection: "visualizers",
    entityLabel: "Visualizer",
    part: null,
  },
  metric: {
    entityType: "metric",
    collection: "metrics",
    entityLabel: "Metric",
    part: null,
  },
  constraint: {
    entityType: "constraint",
    collection: "constraints",
    entityLabel: "Constraint",
    part: null,
  },
} as const satisfies Record<
  CodeItemType,
  {
    entityType: SelectionItemType;
    collection: keyof CodeOwners;
    entityLabel: string;
    part: string | null;
  }
>;

export interface EntityDiagnostics {
  entityType: SelectionItemType;
  entityId: string;
  /** The kind of the entity and its name, or its id when the net does not hold it. */
  label: string;
  /** How many diagnostics of each severity the entity's documents hold. */
  counts: SeverityCounts;
  /** One entry per code document of the entity that has diagnostics. */
  documents: {
    uri: string;
    /** Which code of the entity, where an entity can have more than one. */
    part: string | null;
    diagnostics: Diagnostic[];
  }[];
}

/**
 * The diagnostics of the net's code, listed under the entity each document
 * belongs to. Entities and documents keep the order they come in.
 */
export const groupDiagnosticsByEntity = (
  diagnosticsByUri: ReadonlyMap<string, Diagnostic[]>,
  definition: CodeOwners,
): EntityDiagnostics[] => {
  const groups = new Map<string, EntityDiagnostics>();

  for (const [uri, diagnostics] of diagnosticsByUri) {
    const parsed = parseDocumentUri(uri);
    if (!parsed) {
      continue;
    }
    const owner = ownerOf[parsed.itemType];
    const key = `${owner.entityType}:${parsed.itemId}`;

    let group = groups.get(key);
    if (!group) {
      const entity = definition[owner.collection]?.find(
        (item) => item.id === parsed.itemId,
      );
      group = {
        entityType: owner.entityType,
        entityId: parsed.itemId,
        label: `${owner.entityLabel}: ${entity?.name ?? parsed.itemId}`,
        counts: { error: 0, warning: 0, info: 0 },
        documents: [],
      };
      groups.set(key, group);
    }
    for (const diagnostic of diagnostics) {
      group.counts[severityOfDiagnostic(diagnostic)] += 1;
    }
    group.documents.push({ uri, part: owner.part, diagnostics });
  }

  return [...groups.values()];
};
