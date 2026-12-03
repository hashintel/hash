/**
 * The check on the ids of a document: each is an id of its kind, and no two
 * entities that share a namespace share an id.
 *
 * A net is one namespace, whatever the kind: its places, transitions,
 * component instances, fusions, token types, differential equations and
 * parameters, and for the root net the metrics, constraints and scenarios of
 * the document too. The attributes of a token type are a namespace of their own, and so
 * are the parameters of a scenario and the components of a document.
 */

import { validateEntityId, type EntityIdKind } from "./entity-id";

import type { ID, SDCPN } from "../types/sdcpn";

/** An entity whose id cannot stand. */
export type EntityIdProblem = {
  kind: "entityId";
  /** `invalid`: not an id of its kind. `duplicate`: another entity has it. */
  reason: "invalid" | "duplicate";
  entityKind: EntityIdKind;
  /**
   * The component whose net holds the entity, or null for the root net and
   * for what belongs to the document: a component, a metric, a constraint,
   * a scenario.
   */
  componentId: ID | null;
  /**
   * The token type of a token attribute, the scenario of a scenario
   * parameter. Absent for every other kind.
   */
  ownerId?: ID;
  id: ID;
  severity: "error";
  message: string;
};

const labels: Record<EntityIdKind, string> = {
  place: "place",
  transition: "transition",
  componentInstance: "component instance",
  fusion: "fusion",
  type: "token type",
  differentialEquation: "differential equation",
  component: "component",
  parameter: "parameter",
  metric: "metric",
  constraint: "constraint",
  scenario: "scenario",
  typeElement: "dimension",
  scenarioParameter: "scenario parameter",
};

const capitalize = (text: string): string =>
  `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

type Entry = { entityKind: EntityIdKind; id: ID };

type Scope = {
  componentId: ID | null;
  ownerId?: ID;
  /** Where the namespace is, for a message: `the net`, `component Stage`. */
  where: string;
  entries: Entry[];
};

type NetLists = Pick<
  SDCPN,
  "places" | "transitions" | "types" | "differentialEquations" | "parameters"
> &
  Partial<Pick<SDCPN, "componentInstances" | "fusions">>;

const entriesOf = (
  entityKind: EntityIdKind,
  entities: readonly { id: ID }[] | undefined,
): Entry[] => (entities ?? []).map(({ id }) => ({ entityKind, id }));

const netScopes = (
  net: NetLists,
  componentId: ID | null,
  documentEntries: Entry[],
): Scope[] => {
  const where = componentId === null ? "the net" : `component ${componentId}`;
  return [
    {
      componentId,
      where,
      entries: [
        ...entriesOf("place", net.places),
        ...entriesOf("transition", net.transitions),
        ...entriesOf("componentInstance", net.componentInstances),
        ...entriesOf("fusion", net.fusions),
        ...entriesOf("type", net.types),
        ...entriesOf("differentialEquation", net.differentialEquations),
        ...entriesOf("parameter", net.parameters),
        ...documentEntries,
      ],
    },
    ...net.types.map((type): Scope => ({
      componentId,
      ownerId: type.id,
      where:
        componentId === null
          ? `token type ${type.id}`
          : `token type ${type.id} of component ${componentId}`,
      entries: entriesOf("typeElement", type.elements),
    })),
  ];
};

const scopesOf = (sdcpn: SDCPN): Scope[] => [
  ...netScopes(sdcpn, null, [
    ...entriesOf("metric", sdcpn.metrics),
    ...entriesOf("constraint", sdcpn.constraints),
    ...entriesOf("scenario", sdcpn.scenarios),
  ]),
  ...(sdcpn.scenarios ?? []).map((scenario): Scope => ({
    componentId: null,
    ownerId: scenario.id,
    where: `scenario ${scenario.id}`,
    entries: entriesOf("scenarioParameter", scenario.scenarioParameters),
  })),
  {
    componentId: null,
    where: "the document",
    entries: entriesOf("component", sdcpn.components),
  },
  ...(sdcpn.components ?? []).flatMap((component) =>
    netScopes(component, component.id, []),
  ),
];

/** `a place`, `a place and a transition`, `two places and a metric`. */
const describeOthers = (kinds: readonly EntityIdKind[]): string => {
  const counts = new Map<EntityIdKind, number>();
  for (const kind of kinds) {
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  const parts = [...counts].map(([kind, count]) =>
    count === 1 ? `another ${labels[kind]}` : `${count} other ${labels[kind]}s`,
  );
  return parts.length <= 1
    ? (parts[0] ?? "")
    : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)!}`;
};

/**
 * Every entity of the document whose id is not an id of its kind, and every
 * entity that shares its id with another of its namespace: one problem for
 * each entity, so each can be found. A document with a problem cannot run.
 */
export const checkEntityIds = (sdcpn: SDCPN): EntityIdProblem[] =>
  scopesOf(sdcpn).flatMap((scope) => {
    const sharing = new Map<ID, EntityIdKind[]>();
    for (const { id, entityKind } of scope.entries) {
      sharing.set(id, [...(sharing.get(id) ?? []), entityKind]);
    }
    return scope.entries.flatMap(({ entityKind, id }, index) => {
      const located = {
        kind: "entityId" as const,
        entityKind,
        componentId: scope.componentId,
        ...(scope.ownerId === undefined ? {} : { ownerId: scope.ownerId }),
        id,
        severity: "error" as const,
      };
      const problems: EntityIdProblem[] = [];
      const validation = validateEntityId(entityKind, id);
      // Reported once for an id several entities share.
      const isFirst =
        scope.entries.findIndex(
          (entry) => entry.id === id && entry.entityKind === entityKind,
        ) === index;
      if (!validation.valid && isFirst) {
        problems.push({
          ...located,
          reason: "invalid",
          message: `${capitalize(labels[entityKind])} \`${id}\` of ${scope.where}: ${validation.error}`,
        });
      }
      const kinds = sharing.get(id) ?? [];
      if (kinds.length > 1) {
        const others = [...kinds];
        others.splice(others.indexOf(entityKind), 1);
        problems.push({
          ...located,
          reason: "duplicate",
          message: `${capitalize(labels[entityKind])} \`${id}\` shares its ID with ${describeOthers(others)} of ${scope.where}. Every ID is unique there.`,
        });
      }
      return problems;
    });
  });

/** One sentence that names every problem, for an error that refuses a run. */
export const describeEntityIdProblems = (
  problems: readonly EntityIdProblem[],
): string =>
  `The net cannot run until its IDs are fixed. ${problems
    .map(({ message }) => message)
    .join(" ")}`;
