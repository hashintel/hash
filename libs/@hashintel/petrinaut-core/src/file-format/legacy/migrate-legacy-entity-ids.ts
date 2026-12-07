/**
 * Reads documents saved before ids were readable. Such a document gives
 * every entity an opaque id and a `name`, a parameter a `variableName`, a
 * token attribute an `elementId` and a scenario parameter an `identifier`.
 * Here the name becomes the id, in the case of its kind, and every arc,
 * reference and piece of code follows. A parameter and a scenario keep the
 * name beside the id. Nothing else writes these keys: this module is the one
 * place that knows them.
 */

import {
  applyEntityIdChanges,
  type DocumentIdChanges,
  type IdBearingDocument,
  type NetEntityKind,
  type NetIdChanges,
  type UnrewrittenCode,
} from "../../document/entity-ids";
import { isPetrinautId, toPetrinautId } from "../../document/petrinaut-id";
import {
  isEntityId,
  newEntityId,
  uniqueEntityId,
  type EntityIdKind,
} from "../../validation/entity-id";

import type { ID } from "../../types/sdcpn";

type LegacyEntity = { id: ID; name?: string };

type LegacyAttribute = { id?: ID; elementId?: string; name?: string };

type LegacyType = LegacyEntity & { elements: LegacyAttribute[] };

type LegacyParameter = LegacyEntity & { variableName?: string };

type LegacyScenarioParameter = { id?: ID; identifier?: string };

type LegacyScenario = LegacyEntity & {
  scenarioParameters?: LegacyScenarioParameter[];
};

type LegacyNet = {
  places: LegacyEntity[];
  transitions: LegacyEntity[];
  types?: LegacyType[];
  differentialEquations?: LegacyEntity[];
  parameters?: LegacyParameter[];
  componentInstances?: LegacyEntity[];
};

/**
 * As much of a document as this module reads. A current document fits it
 * too: every key of the older shape is optional.
 */
export type LegacyEntityIdDocument = LegacyNet & {
  scenarios?: LegacyScenario[];
  metrics?: LegacyEntity[];
  components?: (LegacyNet & LegacyEntity)[];
};

/** One entity of a document that was brought to readable ids. */
export type MigratedEntityId = {
  kind: EntityIdKind;
  /**
   * The component whose net holds the entity, under the id the component has
   * now. Null for the root net, and for a component, a metric and a scenario.
   */
  componentId: ID | null;
  /**
   * The token type of a token attribute and the scenario of a scenario
   * parameter, under the id each has now. Absent for every other kind.
   */
  ownerId?: ID;
  /**
   * The id the entity had, as a build before this one gave it out: the
   * Petrinaut id of what the document stored. For a scenario parameter, its
   * `identifier`.
   */
  from: ID;
  /** The id the entity has now. */
  to: ID;
  /**
   * What the document called the entity: its `name`, or the `variableName`
   * of a parameter. Absent where it had none.
   */
  formerName?: string;
};

/** What bringing a document to readable ids did. */
export type EntityIdMigration = {
  /** Every entity of the document, with the id it had and the id it has. */
  ids: MigratedEntityId[];
  /**
   * Those whose id is not what the document called them, as written: the
   * name was put in the case of its kind, shortened, or numbered because
   * another entity of the net had taken it.
   */
  adjusted: MigratedEntityId[];
  /** Code that reads an entity under a former name, and was left as it is. */
  unrewritten: UnrewrittenCode[];
};

const isNamed = (entity: LegacyEntity): boolean =>
  typeof entity.name === "string";

/**
 * A scenario keeps its name, so a name alone does not date it: one saved
 * before ids were readable has a name and an id that is not one.
 */
const isLegacyScenario = (scenario: LegacyScenario): boolean =>
  isNamed(scenario) && !isEntityId("scenario", scenario.id);

const isLegacyNet = (net: LegacyNet): boolean =>
  [
    net.places,
    net.transitions,
    net.types,
    net.differentialEquations,
    net.componentInstances,
  ].some((entities) => entities?.some(isNamed) ?? false) ||
  (net.parameters ?? []).some(
    (parameter) => parameter.variableName !== undefined,
  ) ||
  (net.types ?? []).some((type) =>
    type.elements.some(
      (element) =>
        element.elementId !== undefined || element.name !== undefined,
    ),
  );

/** Whether any entity of `document` is written as it was before ids were readable. */
const isLegacyDocument = (document: LegacyEntityIdDocument): boolean =>
  isLegacyNet(document) ||
  (document.components ?? []).some(
    (component) => isNamed(component) || isLegacyNet(component),
  ) ||
  (document.metrics ?? []).some(isNamed) ||
  (document.scenarios ?? []).some(
    (scenario) =>
      isLegacyScenario(scenario) ||
      (scenario.scenarioParameters ?? []).some(
        (parameter) => parameter.identifier !== undefined,
      ),
  );

// ---------------------------------------------------------------------------
// The current shape, with each entity still under the id it had
// ---------------------------------------------------------------------------

const withoutName = <Entity extends LegacyEntity>(entity: Entity): Entity => {
  if (!("name" in entity)) {
    return entity;
  }
  const { name: _name, ...rest } = entity;
  return rest as Entity;
};

/** What code read a token attribute by. */
const attributeKey = (element: LegacyAttribute): string =>
  element.name ?? element.id ?? element.elementId ?? "";

/** What code read a scenario parameter by. */
const scenarioParameterKey = (parameter: LegacyScenarioParameter): string =>
  parameter.identifier ?? parameter.id ?? "";

const reshapeNet = <Net extends LegacyNet>(net: Net): Net => ({
  ...net,
  places: net.places.map(withoutName),
  transitions: net.transitions.map(withoutName),
  ...(net.types === undefined
    ? {}
    : {
        types: net.types.map((type) => ({
          ...withoutName(type),
          // Under what code read it by, until it takes its id.
          elements: type.elements.map((element) => {
            const {
              elementId: _elementId,
              name: _name,
              id: _id,
              ...rest
            } = element;
            return { id: attributeKey(element), ...rest };
          }),
        })),
      }),
  ...(net.differentialEquations === undefined
    ? {}
    : { differentialEquations: net.differentialEquations.map(withoutName) }),
  ...(net.parameters === undefined
    ? {}
    : {
        // A parameter keeps its name, which no code reads.
        parameters: net.parameters.map((parameter) => {
          const { variableName, ...rest } = parameter;
          return { ...rest, name: rest.name ?? variableName ?? rest.id };
        }),
      }),
  ...(net.componentInstances === undefined
    ? {}
    : { componentInstances: net.componentInstances.map(withoutName) }),
});

const reshapeDocument = <Document extends LegacyEntityIdDocument>(
  document: Document,
): Document => ({
  ...reshapeNet(document),
  ...(document.components === undefined
    ? {}
    : {
        components: document.components.map((component) =>
          withoutName(reshapeNet(component)),
        ),
      }),
  ...(document.metrics === undefined
    ? {}
    : { metrics: document.metrics.map(withoutName) }),
  ...(document.scenarios === undefined
    ? {}
    : {
        // A scenario keeps its name, which nothing reads it by.
        scenarios: document.scenarios.map((scenario) => {
          return scenario.scenarioParameters === undefined
            ? scenario
            : {
                ...scenario,
                scenarioParameters: scenario.scenarioParameters.map(
                  (parameter) =>
                    Object.fromEntries(
                      Object.entries({
                        ...parameter,
                        identifier: scenarioParameterKey(parameter),
                      })
                        .filter(([key]) => key !== "id")
                        .map(([key, value]) => [
                          key === "identifier" ? "id" : key,
                          value,
                        ]),
                    ),
                ),
              };
        }),
      }),
});

// ---------------------------------------------------------------------------
// The id each entity takes
// ---------------------------------------------------------------------------

/** An entity that needs an id: the key it is known by, and the text to make its id from. */
type Source = { kind: EntityIdKind; key: string; text: string | undefined };

type Allocation = Partial<Record<EntityIdKind, Map<string, ID>>>;

/**
 * Gives each source an id nobody else in `tiers` has. Within a tier, a
 * source whose text is already an id of its kind keeps it before any other
 * is served, so code that read an entity by that text still does. A text
 * that is not an id is put in the case of the kind and numbered where it is
 * taken, and a source with no text starts from the word of its kind. An
 * earlier tier is served whole before a later one.
 */
const allocate = (tiers: readonly (readonly Source[])[]): Allocation => {
  const taken = new Set<string>();
  const ids: Allocation = {};
  const isServed = (source: Source): boolean =>
    ids[source.kind]?.has(source.key) ?? false;
  const give = (source: Source, id: ID) => {
    (ids[source.kind] ??= new Map()).set(source.key, id);
    taken.add(id);
  };
  for (const tier of tiers) {
    for (const source of tier) {
      const text = source.text?.trim() ?? "";
      if (
        !isServed(source) &&
        isEntityId(source.kind, text) &&
        !taken.has(text)
      ) {
        give(source, text);
      }
    }
    for (const source of tier) {
      if (isServed(source)) {
        continue;
      }
      const text = source.text?.trim() ?? "";
      give(
        source,
        text === ""
          ? newEntityId(source.kind, taken)
          : uniqueEntityId(source.kind, text, taken),
      );
    }
  }
  return ids;
};

/**
 * The text an entity's id is made from: its name, or without one the id it
 * was stored under where a person wrote that, as `waiting room` or `p1`. A
 * UUID reads as nothing, and the entity takes the id of a new one.
 */
const textOf = (entity: LegacyEntity): string | undefined =>
  entity.name ??
  (isPetrinautId(entity.id.toLowerCase()) ? undefined : entity.id);

const sourcesOf = (
  kind: EntityIdKind,
  entities: readonly LegacyEntity[] | undefined,
): Source[] =>
  (entities ?? []).map((entity) => ({
    kind,
    key: entity.id,
    text: textOf(entity),
  }));

/**
 * A scenario that has an id already keeps it, whatever its name: a scenario
 * saved since ids were readable can carry both.
 */
const scenarioSourcesOf = (
  scenarios: readonly LegacyScenario[] | undefined,
): Source[] =>
  (scenarios ?? []).map((scenario) => ({
    kind: "scenario",
    key: scenario.id,
    text: isLegacyScenario(scenario)
      ? scenario.name
      : textOf({ id: scenario.id }),
  }));

/** The names code read the entities of one kind by, where they had one. */
const namesOf = (
  entities: readonly LegacyEntity[] | undefined,
  nameOf: (entity: LegacyEntity) => string | undefined = (entity) =>
    entity.name,
): Map<ID, string> =>
  new Map(
    (entities ?? []).flatMap((entity) => {
      const name = nameOf(entity);
      return name === undefined ? [] : [[entity.id, name] as const];
    }),
  );

/**
 * The ids of one net. What code reads is served first: a place, a parameter,
 * a component instance and a metric keep a name that is already an id before
 * a transition or a token type of the same name does.
 */
const allocateNet = (
  net: LegacyNet,
  document: LegacyEntityIdDocument | null,
): Allocation =>
  allocate([
    [
      ...sourcesOf("place", net.places),
      ...(net.parameters ?? []).map((parameter): Source => ({
        kind: "parameter",
        key: parameter.id,
        text: parameter.variableName ?? textOf(parameter),
      })),
      ...sourcesOf("componentInstance", net.componentInstances),
      ...sourcesOf("metric", document?.metrics),
    ],
    [
      ...sourcesOf("type", net.types),
      ...sourcesOf("differentialEquation", net.differentialEquations),
      ...sourcesOf("transition", net.transitions),
      ...scenarioSourcesOf(document?.scenarios),
    ],
  ]);

/** A scenario whose name is its id, as written, has no use for the name. */
const withoutRedundantScenarioNames = <Migrated extends IdBearingDocument>(
  document: Migrated,
): Migrated => {
  const scenarios = (document as { scenarios?: LegacyScenario[] }).scenarios;
  if (scenarios === undefined) {
    return document;
  }
  return {
    ...document,
    scenarios: scenarios.map((scenario) =>
      scenario.name === scenario.id ? withoutName(scenario) : scenario,
    ),
  };
};

const netKinds = [
  "place",
  "transition",
  "componentInstance",
  "type",
  "differentialEquation",
  "parameter",
] as const satisfies readonly NetEntityKind[];

const listOf = (net: LegacyNet, kind: NetEntityKind): LegacyEntity[] => {
  switch (kind) {
    case "place":
      return net.places;
    case "transition":
      return net.transitions;
    case "componentInstance":
      return net.componentInstances ?? [];
    case "type":
      return net.types ?? [];
    case "differentialEquation":
      return net.differentialEquations ?? [];
    case "parameter":
      return net.parameters ?? [];
  }
};

/**
 * Brings a document saved before ids were readable to the current shape:
 * each entity takes the name it had as its id, in the case of its kind, and
 * every arc, reference and piece of code that named it follows. A parameter
 * takes its `variableName` and keeps its `name`.
 *
 * A name two entities of a net share goes to the first, and the others are
 * numbered. Code that could not be rewritten is left as it is and listed.
 *
 * Returns a current document itself, with no migration. Expects components
 * under `components`, fusions without an id and the equations of a place in
 * its `dynamics`: `migrateLegacyComponentKeys`, `migrateLegacyFusions` and
 * `migrateLegacyDynamics` come first.
 */
export const migrateLegacyEntityIds = <Document extends LegacyEntityIdDocument>(
  document: Document,
): { document: Document; migration: EntityIdMigration | null } => {
  if (!isLegacyDocument(document)) {
    return { document, migration: null };
  }

  const componentIds =
    allocate([sourcesOf("component", document.components)]).component ??
    new Map<string, ID>();

  const nets = new Map<ID | null, NetIdChanges>();
  const scenarioParameters = new Map<ID, Map<string, ID>>();
  const ids: MigratedEntityId[] = [];
  let rootAllocation: Allocation = {};

  const migrateNet = (net: LegacyNet, componentId: ID | null) => {
    const allocation = allocateNet(net, componentId === null ? document : null);
    if (componentId === null) {
      rootAllocation = allocation;
    }
    const netId =
      componentId === null
        ? null
        : (componentIds.get(componentId) ?? componentId);

    const attributes = new Map<ID, Map<string, ID>>();
    for (const type of net.types ?? []) {
      const own =
        allocate([
          type.elements.map((element) => ({
            kind: "typeElement",
            key: attributeKey(element),
            text: attributeKey(element),
          })),
        ]).typeElement ?? new Map<string, ID>();
      attributes.set(type.id, own);
      const ownerId = allocation.type?.get(type.id) ?? type.id;
      for (const element of type.elements) {
        const key = attributeKey(element);
        ids.push({
          kind: "typeElement",
          componentId: netId,
          ownerId,
          from:
            element.elementId === undefined
              ? key
              : toPetrinautId(element.elementId),
          to: own.get(key) ?? key,
          ...(element.name === undefined ? {} : { formerName: element.name }),
        });
      }
    }

    for (const kind of netKinds) {
      for (const entity of listOf(net, kind)) {
        const formerName =
          kind === "parameter"
            ? ((entity as LegacyParameter).variableName ?? entity.name)
            : entity.name;
        ids.push({
          kind,
          componentId: netId,
          from: toPetrinautId(entity.id),
          to: allocation[kind]?.get(entity.id) ?? entity.id,
          ...(formerName === undefined ? {} : { formerName }),
        });
      }
    }

    nets.set(componentId, {
      ids: Object.fromEntries(
        netKinds.map((kind) => [kind, allocation[kind] ?? new Map()]),
      ),
      formerNames: {
        place: namesOf(net.places),
        parameter: namesOf(
          net.parameters,
          (parameter: LegacyParameter) => parameter.variableName,
        ),
        componentInstance: namesOf(net.componentInstances),
      },
      attributes,
    });
  };

  migrateNet(document, null);
  for (const component of document.components ?? []) {
    migrateNet(component, component.id);
    ids.push({
      kind: "component",
      componentId: null,
      from: toPetrinautId(component.id),
      to: componentIds.get(component.id) ?? component.id,
      ...(component.name === undefined ? {} : { formerName: component.name }),
    });
  }
  for (const metric of document.metrics ?? []) {
    ids.push({
      kind: "metric",
      componentId: null,
      from: toPetrinautId(metric.id),
      to: rootAllocation.metric?.get(metric.id) ?? metric.id,
      ...(metric.name === undefined ? {} : { formerName: metric.name }),
    });
  }
  for (const scenario of document.scenarios ?? []) {
    const scenarioId = rootAllocation.scenario?.get(scenario.id) ?? scenario.id;
    ids.push({
      kind: "scenario",
      componentId: null,
      from: toPetrinautId(scenario.id),
      to: scenarioId,
      ...(isLegacyScenario(scenario) && scenario.name !== undefined
        ? { formerName: scenario.name }
        : {}),
    });
    const own =
      allocate([
        (scenario.scenarioParameters ?? []).map((parameter) => ({
          kind: "scenarioParameter",
          key: scenarioParameterKey(parameter),
          text: scenarioParameterKey(parameter),
        })),
      ]).scenarioParameter ?? new Map<string, ID>();
    scenarioParameters.set(scenario.id, own);
    for (const parameter of scenario.scenarioParameters ?? []) {
      const key = scenarioParameterKey(parameter);
      ids.push({
        kind: "scenarioParameter",
        componentId: null,
        ownerId: scenarioId,
        from: key,
        to: own.get(key) ?? key,
      });
    }
  }

  const changes: DocumentIdChanges = {
    nets,
    components: componentIds,
    metrics: rootAllocation.metric,
    scenarios: rootAllocation.scenario,
    scenarioParameters,
  };
  // Every key of the older shape is gone here, which the type of the
  // document cannot say: the walk reads it as the current document it is.
  const reshaped = reshapeDocument(document) as unknown as IdBearingDocument;
  const { document: migrated, effects } = applyEntityIdChanges(
    reshaped,
    changes,
  );

  return {
    document: withoutRedundantScenarioNames(migrated) as unknown as Document,
    migration: {
      ids,
      adjusted: ids.filter((entry) =>
        entry.formerName !== undefined
          ? entry.to !== entry.formerName
          : entry.kind === "scenarioParameter" && entry.to !== entry.from,
      ),
      unrewritten: effects.unrewritten,
    },
  };
};
