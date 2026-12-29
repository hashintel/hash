/**
 * The names of a document as namespaces: the names taken where an entity is
 * named, whether a text can name it there, and every entity whose name
 * cannot stand.
 *
 * A net is one namespace, whatever the kind: its places, transitions,
 * component instances, token types, differential equations, parameters and
 * visualizers, and for the root net the metrics, constraints and scenarios of
 * the document too. The attributes of a token type are a namespace of their
 * own, and so are the parameters of a scenario and the components of a
 * document.
 */

import {
  entityNameKindLabel,
  validateEntityName,
  type EntityNameKind,
  type EntityNameValidation,
} from "./entity-name";

import type { ID, SDCPN } from "../types/sdcpn";

/** The kinds whose names share the namespace of a net. */
export type NetEntityNameKind =
  | "place"
  | "transition"
  | "componentInstance"
  | "type"
  | "differentialEquation"
  | "parameter"
  | "visualizer";

/**
 * Where an entity is named. `componentId` is the component whose net holds
 * the entity, or null for the root net.
 */
export type EntityNameSite =
  | { kind: NetEntityNameKind; componentId: ID | null }
  | { kind: "metric" | "constraint" | "scenario" | "component" }
  | { kind: "typeElement"; componentId: ID | null; typeId: ID }
  | { kind: "scenarioParameter"; scenarioId: ID };

/** An entity whose name cannot stand. */
export type EntityNameProblem = {
  kind: "entityName";
  /** `invalid`: not a name of its kind. `duplicate`: another entity has it. */
  reason: "invalid" | "duplicate";
  entityKind: EntityNameKind;
  /**
   * The component whose net holds the entity, or null for the root net and
   * for what belongs to the document: a component, a metric, a scenario.
   */
  componentId: ID | null;
  /**
   * The token type of a token attribute, the scenario of a scenario
   * parameter. Absent for every other kind.
   */
  ownerId?: ID;
  id: ID;
  name: string;
  severity: "error";
  message: string;
};

type Named = { id: ID; name: string };

type Entry = Named & { entityKind: EntityNameKind };

export type Scope = {
  /** Which of the four namespaces of a document this is. */
  space: "net" | "typeElements" | "scenarioParameters" | "components";
  componentId: ID | null;
  ownerId?: ID;
  /** Where the namespace is, for a message: `the net`, `component Stage`. */
  where: string;
  entries: Entry[];
};

/**
 * What of a net shares one namespace. The metrics, the constraints and the
 * scenarios belong to the document, so only the root net has them.
 */
export type NamedNet = {
  places: readonly Named[];
  transitions: readonly Named[];
  types: readonly Named[];
  differentialEquations: readonly Named[];
  parameters: readonly Named[];
  componentInstances?: readonly Named[];
  visualizers?: readonly Named[];
  metrics?: readonly Named[];
  constraints?: readonly Named[];
  scenarios?: readonly Named[];
};

const capitalize = (text: string): string =>
  `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

const entriesOf = (
  entityKind: EntityNameKind,
  entities: readonly Named[] | undefined,
): Entry[] =>
  (entities ?? []).map(({ id, name }) => ({ entityKind, id, name }));

const netEntries = (net: NamedNet): Entry[] => [
  ...entriesOf("place", net.places),
  ...entriesOf("transition", net.transitions),
  ...entriesOf("componentInstance", net.componentInstances),
  ...entriesOf("type", net.types),
  ...entriesOf("differentialEquation", net.differentialEquations),
  ...entriesOf("parameter", net.parameters),
  ...entriesOf("visualizer", net.visualizers),
  ...entriesOf("metric", net.metrics),
  ...entriesOf("constraint", net.constraints),
  ...entriesOf("scenario", net.scenarios),
];

/**
 * The names of the entities that share the namespace of `net`: what a new
 * entity of the net cannot be named.
 */
export const netEntityNames = (net: NamedNet): Set<string> =>
  new Set(netEntries(net).map(({ name }) => name));

/** A net as the document holds it: the root net, or the net of a component. */
type DocumentNet = Pick<
  SDCPN,
  "places" | "transitions" | "types" | "differentialEquations" | "parameters"
> &
  Partial<
    Pick<
      SDCPN,
      | "componentInstances"
      | "visualizers"
      | "metrics"
      | "constraints"
      | "scenarios"
    >
  >;

const netOf = (
  sdcpn: SDCPN,
  componentId: ID | null,
): { net: DocumentNet; where: string } | undefined => {
  if (componentId === null) {
    return { net: sdcpn, where: "the net" };
  }
  const component = sdcpn.components?.find(({ id }) => id === componentId);
  return component && { net: component, where: `component ${component.name}` };
};

const netScope = (sdcpn: SDCPN, componentId: ID | null): Scope | undefined => {
  const found = netOf(sdcpn, componentId);
  return (
    found && {
      space: "net",
      componentId,
      where: found.where,
      entries: netEntries(found.net),
    }
  );
};

const typeScopes = (sdcpn: SDCPN, componentId: ID | null): Scope[] => {
  const found = netOf(sdcpn, componentId);
  return (found?.net.types ?? []).map((type) => ({
    space: "typeElements",
    componentId,
    ownerId: type.id,
    where:
      componentId === null
        ? `token type ${type.name}`
        : `token type ${type.name} of ${found!.where}`,
    entries: entriesOf("typeElement", type.elements),
  }));
};

const scenarioScopes = (sdcpn: SDCPN): Scope[] =>
  (sdcpn.scenarios ?? []).map((scenario) => ({
    space: "scenarioParameters",
    componentId: null,
    ownerId: scenario.id,
    where: `scenario ${scenario.name}`,
    entries: entriesOf("scenarioParameter", scenario.scenarioParameters),
  }));

const componentsScope = (sdcpn: SDCPN): Scope => ({
  space: "components",
  componentId: null,
  where: "the document",
  entries: entriesOf("component", sdcpn.components),
});

/** Every namespace of the document: each net, token type and scenario, and the components. */
export const scopesOf = (sdcpn: SDCPN): Scope[] =>
  [null, ...(sdcpn.components ?? []).map(({ id }) => id)]
    .flatMap((componentId) => [
      netScope(sdcpn, componentId),
      ...typeScopes(sdcpn, componentId),
    ])
    .concat(scenarioScopes(sdcpn), componentsScope(sdcpn))
    .filter((scope) => scope !== undefined);

const scopeAt = (sdcpn: SDCPN, site: EntityNameSite): Scope | undefined => {
  switch (site.kind) {
    case "component":
      return componentsScope(sdcpn);
    case "metric":
    case "constraint":
    case "scenario":
      return netScope(sdcpn, null);
    case "typeElement":
      return typeScopes(sdcpn, site.componentId).find(
        ({ ownerId }) => ownerId === site.typeId,
      );
    case "scenarioParameter":
      return scenarioScopes(sdcpn).find(
        ({ ownerId }) => ownerId === site.scenarioId,
      );
    default:
      return netScope(sdcpn, site.componentId);
  }
};

const entriesAt = (
  sdcpn: SDCPN,
  site: EntityNameSite,
  exceptId: ID | undefined,
): Entry[] =>
  (scopeAt(sdcpn, site)?.entries ?? []).filter(
    ({ entityKind, id }) => !(entityKind === site.kind && id === exceptId),
  );

/**
 * The names taken where an entity of `site` is named: what a new entity
 * there cannot be named. `exceptId` leaves out the entity being renamed.
 */
export const takenEntityNames = (
  sdcpn: SDCPN,
  site: EntityNameSite,
  exceptId?: ID,
): Set<string> =>
  new Set(entriesAt(sdcpn, site, exceptId).map(({ name }) => name));

/**
 * Whether `input` can name an entity at `site`: a name of its kind that no
 * other entity has there, and why not otherwise. `exceptId` is the entity
 * being renamed, which can keep its own name.
 */
export const validateEntityNameAt = (
  sdcpn: SDCPN,
  site: EntityNameSite,
  input: string,
  exceptId?: ID,
): EntityNameValidation => {
  const result = validateEntityName(site.kind, input);
  if (!result.valid) {
    return result;
  }
  const holder = entriesAt(sdcpn, site, exceptId).find(
    ({ name }) => name === result.name,
  );
  if (holder) {
    const where = scopeAt(sdcpn, site)?.where ?? "the net";
    return {
      valid: false,
      error: `A ${entityNameKindLabel(holder.entityKind)} of ${where} is already named \`${result.name}\`. Every name is unique there.`,
    };
  }
  return result;
};

/** The kinds of `kinds` with how many of each, as a phrase: `one, two and three`. */
const describeKinds = (
  kinds: readonly EntityNameKind[],
  phrase: (label: string, count: number) => string,
): string => {
  const counts = new Map<EntityNameKind, number>();
  for (const kind of kinds) {
    counts.set(kind, (counts.get(kind) ?? 0) + 1);
  }
  const parts = [...counts].map(([kind, count]) =>
    phrase(entityNameKindLabel(kind), count),
  );
  return parts.length <= 1
    ? (parts[0] ?? "")
    : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)!}`;
};

/** `another place`, `another place and another transition`, `2 other places`. */
const describeOthers = (kinds: readonly EntityNameKind[]): string =>
  describeKinds(kinds, (label, count) =>
    count === 1 ? `another ${label}` : `${count} other ${label}s`,
  );

/** The kinds that share each name of `scope` more than one entity has. */
const sharedNamesOf = (scope: Scope): Map<string, EntityNameKind[]> => {
  const holders = new Map<string, EntityNameKind[]>();
  for (const { name, entityKind } of scope.entries) {
    holders.set(name, [...(holders.get(name) ?? []), entityKind]);
  }
  return new Map([...holders].filter(([, kinds]) => kinds.length > 1));
};

/** A name two or more entities of one namespace share. */
export type SharedEntityName = {
  /** How many entities have the name. */
  holders: number;
  /** The sentence that refuses the edit which made them share it. */
  refusal: string;
};

/**
 * The names two or more entities of one namespace share, each under a key
 * that tells its namespace and the name. An edit makes a name shared when it
 * adds a key, or a holder to one.
 */
export const sharedEntityNames = (
  sdcpn: SDCPN,
): Map<string, SharedEntityName> =>
  new Map(
    scopesOf(sdcpn).flatMap((scope) =>
      [...sharedNamesOf(scope)].map(
        ([name, kinds]): [string, SharedEntityName] => [
          JSON.stringify([
            scope.space,
            scope.componentId,
            scope.ownerId ?? null,
            name,
          ]),
          {
            holders: kinds.length,
            refusal: `\`${name}\` would name ${describeKinds(
              kinds,
              (label, count) =>
                count === 1 ? `a ${label}` : `${count} ${label}s`,
            )} of ${scope.where}. Every name is unique there.`,
          },
        ],
      ),
    ),
  );

/**
 * Every entity of the document whose name is not a name of its kind, and
 * every entity that shares its name with another of its namespace: one
 * problem for each entity, so each can be found.
 */
export const checkEntityNames = (sdcpn: SDCPN): EntityNameProblem[] =>
  scopesOf(sdcpn).flatMap((scope) => {
    const sharing = sharedNamesOf(scope);
    return scope.entries.flatMap(({ entityKind, id, name }) => {
      const located = {
        kind: "entityName" as const,
        entityKind,
        componentId: scope.componentId,
        ...(scope.ownerId === undefined ? {} : { ownerId: scope.ownerId }),
        id,
        name,
        severity: "error" as const,
      };
      const label = capitalize(entityNameKindLabel(entityKind));
      const problems: EntityNameProblem[] = [];
      const validation = validateEntityName(entityKind, name);
      if (!validation.valid || validation.name !== name) {
        problems.push({
          ...located,
          reason: "invalid",
          message: `${label} \`${name}\` of ${scope.where}: ${
            validation.valid
              ? `The name of a ${entityNameKindLabel(entityKind)} has no space around it.`
              : validation.error
          }`,
        });
      }
      const kinds = sharing.get(name);
      if (kinds) {
        const others = [...kinds];
        others.splice(others.indexOf(entityKind), 1);
        problems.push({
          ...located,
          reason: "duplicate",
          message: `${label} \`${name}\` shares its name with ${describeOthers(others)} of ${scope.where}. Every name is unique there.`,
        });
      }
      return problems;
    });
  });
