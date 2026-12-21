import { netVisualizerId, parseDocumentUri } from "@hashintel/petrinaut-core";

import { severityOfDiagnostic } from "../../../../shared/diagnostic-severity";

import type { SeverityCounts } from "./severity-counts";
import type { Diagnostic, SelectionItemType } from "@hashintel/petrinaut-core";

type NamedEntity = { id: string; name: string };

/** What the grouping reads of a net: the entities that own code. */
interface CodeOwners {
  transitions: readonly NamedEntity[];
  differentialEquations: readonly NamedEntity[];
  places: readonly NamedEntity[];
  /** The root net's own visualizers. */
  visualizers?: readonly NamedEntity[];
  /** The components of the document, each a net with visualizers of its own. */
  components?: readonly (NamedEntity & {
    visualizers?: readonly NamedEntity[];
  })[];
}

/**
 * What owns a code document: an item of the net, which can be selected, or a
 * net itself, the root net or a component, for the net's own visualizers.
 */
export type DiagnosticsEntityType = SelectionItemType | "net";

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
    entityType: "net",
    collection: "components",
    entityLabel: "Net",
    part: "Visualizer",
  },
} as const satisfies Record<
  CodeItemType,
  {
    entityType: DiagnosticsEntityType;
    collection: keyof CodeOwners;
    entityLabel: string;
    part: string | null;
  }
>;

/** The name the root net goes by, which no entity of the document holds. */
const rootNetName = "Root";

/** The entity a group is of, and the part of it one code document is. */
type Owner = { entityId: string; name: string; part: string | null };

/**
 * The owner of a code document. A visualizer of a net is listed under its
 * net, as the part that carries its name: a net can have several.
 */
const findOwner = (
  definition: CodeOwners,
  itemType: CodeItemType,
  itemId: string,
): Owner => {
  const { collection, part } = ownerOf[itemType];
  if (itemType !== "net-visualizer") {
    const entity = definition[collection]?.find((item) => item.id === itemId);
    return { entityId: itemId, name: entity?.name ?? itemId, part };
  }
  const nets = [
    {
      id: netVisualizerId(null),
      name: rootNetName,
      visualizers: definition.visualizers,
    },
    ...(definition.components ?? []),
  ];
  for (const net of nets) {
    const visualizer = net.visualizers?.find((item) => item.id === itemId);
    if (visualizer) {
      return {
        entityId: net.id,
        name: net.name,
        part: `${part}: ${visualizer.name}`,
      };
    }
  }
  return { entityId: itemId, name: itemId, part };
};

export interface EntityDiagnostics {
  entityType: DiagnosticsEntityType;
  /** The entity's id. For a net, its `netVisualizerId`, whichever of its visualizers the documents are. */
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
    const { entityType, entityLabel } = ownerOf[parsed.itemType];
    const owner = findOwner(definition, parsed.itemType, parsed.itemId);
    const key = `${entityType}:${owner.entityId}`;

    let group = groups.get(key);
    if (!group) {
      group = {
        entityType,
        entityId: owner.entityId,
        label: `${entityLabel}: ${owner.name}`,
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
