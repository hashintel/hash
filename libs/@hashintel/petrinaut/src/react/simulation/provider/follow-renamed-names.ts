import {
  followNameChangesInAdHocScenario,
  type AdHocScenarioState,
  type SDCPN,
} from "@hashintel/petrinaut-core";

/** The parts of the run configuration that name an entity by its name. */
type NameKeyedConfiguration = {
  /** By the name of a parameter of the root net. */
  parameterValues: Record<string, string>;
  /** By the name of a parameter of the scenario the values were set for. */
  scenarioParameterValues: Record<string, string>;
  /**
   * Its expressions read places, parameters and token attributes of the root
   * net by name, and its shared columns are keyed by attribute names.
   */
  adHocScenario: AdHocScenarioState | null;
};

type Named = { id: string; name: string };

type RenamedNames = ReadonlyMap<string, string>;

const noRenamedNames: RenamedNames = new Map();

/**
 * The entities of `next` that `previous` holds under another name, as the
 * name each had to the name it has.
 */
const renamedNames = (
  previous: readonly Named[] | undefined,
  next: readonly Named[] | undefined,
): RenamedNames => {
  if (previous === next || previous === undefined || next === undefined) {
    return noRenamedNames;
  }
  const formerNames = new Map(previous.map(({ id, name }) => [id, name]));
  const renamed = new Map<string, string>();
  for (const { id, name } of next) {
    const former = formerNames.get(id);
    if (former !== undefined && former !== name) {
      renamed.set(former, name);
    }
  }
  return renamed;
};

/**
 * `record` with each key of `renamed` moved to the new name. A value left
 * under a name an entity takes is dropped: no entity had that name, so the
 * value is not the renamed entity's. The record itself when it holds none of
 * these keys.
 */
const followRenamedKeys = <Value>(
  record: Record<string, Value>,
  renamed: RenamedNames,
): Record<string, Value> => {
  if (renamed.size === 0) {
    return record;
  }
  const newNames = new Set(renamed.values());
  const entries = Object.entries(record);
  if (!entries.some(([key]) => renamed.has(key) || newNames.has(key))) {
    return record;
  }
  // `Object.fromEntries` defines every key as an own property, whatever a
  // stored key says.
  return Object.fromEntries(
    entries.flatMap(([key, value]): [string, Value][] => {
      const newName = renamed.get(key);
      if (newName !== undefined) {
        return [[newName, value]];
      }
      return newNames.has(key) ? [] : [[key, value]];
    }),
  );
};

const scenarioParametersOf = (definition: SDCPN, scenarioId: string | null) =>
  definition.scenarios?.find((scenario) => scenario.id === scenarioId)
    ?.scenarioParameters;

/**
 * `configuration` after the document went from `previous` to `next`: what it
 * holds under a name that changed is under the new name, and the inline
 * scenario reads what it reads by the new name. The configuration itself
 * when none of its names changed. `scenarioId` is the scenario its
 * `scenarioParameterValues` were set for.
 *
 * A marking and the selected scenario are held by id, which a rename leaves
 * as it is.
 */
export const followRenamedNames = <
  Configuration extends NameKeyedConfiguration,
>(
  configuration: Configuration,
  scenarioId: string | null,
  previous: SDCPN,
  next: SDCPN,
): Configuration => {
  const parameterValues = followRenamedKeys(
    configuration.parameterValues,
    renamedNames(previous.parameters, next.parameters),
  );
  // The parameters of one scenario, before and after: another scenario's
  // list is not a later version of this one.
  const scenarioParameterValues = followRenamedKeys(
    configuration.scenarioParameterValues,
    renamedNames(
      scenarioParametersOf(previous, scenarioId),
      scenarioParametersOf(next, scenarioId),
    ),
  );
  const adHocScenario =
    configuration.adHocScenario &&
    followNameChangesInAdHocScenario(
      configuration.adHocScenario,
      previous,
      next,
    );

  return parameterValues === configuration.parameterValues &&
    scenarioParameterValues === configuration.scenarioParameterValues &&
    adHocScenario === configuration.adHocScenario
    ? configuration
    : {
        ...configuration,
        parameterValues,
        scenarioParameterValues,
        adHocScenario,
      };
};
