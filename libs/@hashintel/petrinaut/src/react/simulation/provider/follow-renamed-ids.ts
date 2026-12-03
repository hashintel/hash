import {
  renameEntityId,
  type AdHocScenarioState,
  type EntityIdRename,
  type InitialMarking,
  type SDCPN,
} from "@hashintel/petrinaut-core";

import { renamedIds } from "../../shared/renamed-ids";

/** The parts of the run configuration that name an entity by its id. */
type IdKeyedConfiguration = {
  /** By the id of a parameter of the root net. */
  parameterValues: Record<string, string>;
  /** By the id of a place, as a run reads it. */
  initialMarking: InitialMarking;
  selectedScenarioId: string | null | undefined;
  /** By the id of a parameter of the selected scenario. */
  scenarioParameterValues: Record<string, string>;
  /**
   * By the ids of places, of parameters and of token attributes of the root
   * net, in its keys and in its expressions.
   */
  adHocScenario: AdHocScenarioState | null;
};

type RenamedIds = ReadonlyMap<string, string>;

/**
 * `record` with each key of `renamed` moved to its new id. A value already
 * under a new id is dropped: no entity had that id, so the value is not the
 * renamed entity's. The record itself when it holds none of these keys.
 */
const followRenamedKeys = <Value>(
  record: Record<string, Value>,
  renamed: RenamedIds,
): Record<string, Value> => {
  if (renamed.size === 0) {
    return record;
  }
  const newIds = new Set(renamed.values());
  const entries = Object.entries(record);
  if (!entries.some(([key]) => renamed.has(key) || newIds.has(key))) {
    return record;
  }
  // `Object.fromEntries` defines every key as an own property, whatever a
  // stored key says.
  return Object.fromEntries(
    entries
      .filter(([key]) => !newIds.has(key))
      .map(([key, value]) => [renamed.get(key) ?? key, value]),
  );
};

const scenarioParametersOf = (
  definition: SDCPN,
  scenarioId: string | null | undefined,
) =>
  definition.scenarios?.find((scenario) => scenario.id === scenarioId)
    ?.scenarioParameters;

/** The attributes of the root net's token types whose id changed in place. */
const renamedAttributes = (
  previous: SDCPN,
  next: SDCPN,
): Omit<EntityIdRename, "componentId">[] => {
  const renamedTypes = renamedIds(previous.types, next.types);
  return previous.types.flatMap((type) => {
    const typeId = renamedTypes.get(type.id) ?? type.id;
    const elements = next.types.find(({ id }) => id === typeId)?.elements;
    return Array.from(renamedIds(type.elements, elements), ([from, to]) => ({
      kind: "typeElement" as const,
      ownerId: type.id,
      from,
      to,
    }));
  });
};

/**
 * As much of the root net as an inline definition names, with the definition
 * as its one scenario.
 */
type NetOfAdHocScenario = Pick<
  SDCPN,
  "places" | "transitions" | "types" | "parameters"
> & {
  scenarios: {
    id: string;
    initialState: { type: "adhoc"; content: AdHocScenarioState };
  }[];
};

/**
 * The inline definition with `renames` applied. Core's rename rewrites it as
 * it rewrites a scenario of the document, expressions included, so the
 * definition is handed to it as a scenario of the net.
 */
const followRenamedIdsInAdHocScenario = (
  adHocScenario: AdHocScenarioState,
  previous: SDCPN,
  renames: readonly Omit<EntityIdRename, "componentId">[],
): AdHocScenarioState => {
  let net: NetOfAdHocScenario = {
    places: previous.places,
    transitions: [],
    types: previous.types,
    parameters: previous.parameters,
    scenarios: [
      { id: "inline", initialState: { type: "adhoc", content: adHocScenario } },
    ],
  };
  for (const rename of renames) {
    net = renameEntityId(net, { ...rename, componentId: null }).sdcpn;
  }
  return net.scenarios[0]?.initialState.content ?? adHocScenario;
};

/**
 * `configuration` after the document went from `previous` to `next`: what it
 * holds under an id that changed in place is under the new id. The
 * configuration itself when none of its ids changed.
 *
 * A marking follows a place of the root net, which a run reads by the
 * place's id. A run reads a place inside a component instance by the path of
 * the instance, as `Instance::Place`, and a marking under such a key stays
 * where it is.
 */
export const followRenamedIds = <Configuration extends IdKeyedConfiguration>(
  configuration: Configuration,
  previous: SDCPN,
  next: SDCPN,
): Configuration => {
  const renamedPlaces = renamedIds(previous.places, next.places);
  const renamedParameters = renamedIds(previous.parameters, next.parameters);
  const previousScenarioId = configuration.selectedScenarioId;
  const selectedScenarioId =
    previousScenarioId == null
      ? previousScenarioId
      : (renamedIds(previous.scenarios, next.scenarios).get(
          previousScenarioId,
        ) ?? previousScenarioId);

  const initialMarking = followRenamedKeys(
    configuration.initialMarking,
    renamedPlaces,
  );
  const parameterValues = followRenamedKeys(
    configuration.parameterValues,
    renamedParameters,
  );
  // The parameters of one scenario, before and after: another scenario's
  // list is not a later version of this one.
  const scenarioParameterValues = followRenamedKeys(
    configuration.scenarioParameterValues,
    renamedIds(
      scenarioParametersOf(previous, previousScenarioId),
      scenarioParametersOf(next, selectedScenarioId),
    ),
  );
  const adHocScenario =
    configuration.adHocScenario &&
    followRenamedIdsInAdHocScenario(configuration.adHocScenario, previous, [
      ...renamedAttributes(previous, next),
      ...Array.from(renamedPlaces, ([from, to]) => ({
        kind: "place" as const,
        from,
        to,
      })),
      ...Array.from(renamedParameters, ([from, to]) => ({
        kind: "parameter" as const,
        from,
        to,
      })),
    ]);

  return selectedScenarioId === previousScenarioId &&
    initialMarking === configuration.initialMarking &&
    parameterValues === configuration.parameterValues &&
    scenarioParameterValues === configuration.scenarioParameterValues &&
    adHocScenario === configuration.adHocScenario
    ? configuration
    : {
        ...configuration,
        selectedScenarioId,
        initialMarking,
        parameterValues,
        scenarioParameterValues,
        adHocScenario,
      };
};
