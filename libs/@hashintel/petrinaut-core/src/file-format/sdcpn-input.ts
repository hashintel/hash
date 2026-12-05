import { migrateLegacyComponentKeys } from "./legacy/migrate-legacy-component-keys";
import { migrateLegacyDynamics } from "./legacy/migrate-legacy-dynamics";
import {
  migrateLegacyEntityIds,
  type EntityIdMigration,
} from "./legacy/migrate-legacy-entity-ids";
import { migrateLegacyFusions } from "./legacy/migrate-legacy-fusions";

import type {
  ArcEndpoint,
  Color,
  Component,
  ComponentInstance,
  DefaultImplementation,
  DifferentialEquation,
  Fusion,
  ID,
  Import,
  InputArc,
  InputArcType,
  Metric,
  ModelConstraint,
  OutputArc,
  Parameter,
  Place,
  PortDirection,
  Scenario,
  ScenarioParameter,
  SDCPN,
  Transition,
} from "../types/sdcpn";

/**
 * An entity as a document saved before ids were readable wrote it: with the
 * name its id is now made from.
 */
type Named<Entity> = Entity & {
  /**
   * Read from a document saved before ids were readable, where it becomes the
   * id. A current document does not carry it.
   */
  name?: string;
};

/** A token attribute, or one as it was before ids were readable. */
export type SDCPNColorElementInput =
  | Color["elements"][number]
  | {
      elementId: string;
      name: string;
      type: Color["elements"][number]["type"];
    };

export type SDCPNColorInput = Named<Omit<Color, "elements">> & {
  elements: SDCPNColorElementInput[];
};

/**
 * A parameter, or one as it was before ids were readable: its
 * `variableName` becomes its id, and it keeps its `name`.
 */
export type SDCPNParameterInput = Parameter & { variableName?: string };

/**
 * A fusion, or one as it was when a fusion had an id: the `id`, the `name`
 * and the `description` it carried are dropped.
 */
export type SDCPNFusionInput = Fusion & {
  id?: ID;
  name?: string;
  description?: string;
};

/** A scenario parameter, or one as it was before ids were readable. */
export type SDCPNScenarioParameterInput =
  | ScenarioParameter
  | (Omit<ScenarioParameter, "id"> & { identifier: string });

export type SDCPNScenarioInput = Named<Omit<Scenario, "scenarioParameters">> & {
  scenarioParameters: SDCPNScenarioParameterInput[];
};

export type SDCPNComponentInput = Named<
  Omit<
    Component,
    | "places"
    | "transitions"
    | "types"
    | "differentialEquations"
    | "parameters"
    | "componentInstances"
    | "fusions"
  >
> & {
  places: Named<Place>[];
  transitions: Named<Transition>[];
  types: SDCPNColorInput[];
  differentialEquations: Named<DifferentialEquation>[];
  parameters: SDCPNParameterInput[];
  componentInstances?: Named<ComponentInstance>[];
  fusions?: SDCPNFusionInput[];
};

/**
 * Loose, authoring-friendly variant of {@link SDCPN}.
 *
 * The canonical {@link SDCPN} type is what the editor, simulation, LSP, and
 * serialization consume, so every extension field is present on it. When a
 * host integrates Petrinaut and maps its own domain model into a Petri net, it
 * usually doesn't care about colours, dynamics, stochasticity, or parameters —
 * yet the strict type still forces it to spell out `colorId: null`,
 * `lambdaCode: ""`, empty `types`/`parameters`/`differentialEquations` arrays,
 * and so on for every node.
 *
 * `SDCPNInput` makes all of that optional. Pass it to
 * {@link normalizeSDCPN} (or straight to `createJsonDocHandle`, which
 * normalizes internally) to get a fully-populated {@link SDCPN} with plain-net
 * defaults filled in. A complete {@link SDCPN} is always a valid `SDCPNInput`,
 * so existing callers are unaffected.
 *
 * A document saved before ids were readable is a valid `SDCPNInput` too: each
 * entity may carry the `name` it had, a parameter its `variableName`, a token
 * attribute its `elementId` and a scenario parameter its `identifier`.
 * {@link normalizeSDCPN} turns those into readable ids.
 */
export type SDCPNInput = {
  description?: string;
  metadata?: SDCPN["metadata"];
  places: SDCPNPlaceInput[];
  transitions: SDCPNTransitionInput[];
  /** @default [] */
  types?: SDCPNColorInput[];
  /** @default [] */
  parameters?: SDCPNParameterInput[];
  /** @default [] */
  differentialEquations?: Named<DifferentialEquation>[];
  scenarios?: SDCPNScenarioInput[];
  metrics?: Named<Metric>[];
  constraints?: Named<ModelConstraint>[];
  imports?: Import[];
  components?: SDCPNComponentInput[];
  componentInstances?: Named<ComponentInstance>[];
  fusions?: SDCPNFusionInput[];
  implementations?: DefaultImplementation[];
};

/**
 * What {@link migrateLegacyEntityIds} leaves of an {@link SDCPNInput}: no
 * entity is written as it was before ids were readable.
 */
type CurrentSDCPNInput = Omit<
  SDCPNInput,
  | "types"
  | "parameters"
  | "differentialEquations"
  | "scenarios"
  | "metrics"
  | "constraints"
  | "components"
  | "componentInstances"
  | "fusions"
> & {
  types?: Color[];
  parameters?: Parameter[];
  differentialEquations?: DifferentialEquation[];
  scenarios?: Scenario[];
  metrics?: Metric[];
  constraints?: ModelConstraint[];
  components?: Component[];
  componentInstances?: ComponentInstance[];
  fusions?: Fusion[];
};

export type SDCPNPlaceInput = {
  id: ID;
  /**
   * Read from a document saved before ids were readable, where it becomes the
   * id. A current document does not carry it.
   */
  name?: string;
  description?: string;
  x: number;
  y: number;
  /** @default null */
  colorId?: ID | null;
  /** @default false */
  dynamicsEnabled?: boolean;
  dynamics?: Place["dynamics"];
  /**
   * A net saved before equations composed links one equation here; it
   * loads as the first term of `dynamics`.
   */
  differentialEquationId?: string | null;
  capacity?: Place["capacity"];
  isPort?: boolean;
  portDirection?: PortDirection;
  visualizerCode?: string;
  showAsInitialState?: boolean;
};

/**
 * Arc target: either the `placeId` shorthand for a normal place endpoint, or
 * an explicit {@link ArcEndpoint} (required for component ports). Provide one
 * of the two.
 */
export type SDCPNArcEndpointInput = {
  placeId?: ID;
  endpoint?: ArcEndpoint;
};

export type SDCPNInputArcInput = SDCPNArcEndpointInput & {
  /** @default 1 */
  weight?: number;
  /** @default "standard" */
  type?: InputArcType;
};

export type SDCPNOutputArcInput = SDCPNArcEndpointInput & {
  /** @default 1 */
  weight?: number;
};

export type SDCPNTransitionInput = {
  id: ID;
  /**
   * Read from a document saved before ids were readable, where it becomes the
   * id. A current document does not carry it.
   */
  name?: string;
  description?: string;
  metadata?: Transition["metadata"];
  inputArcs: SDCPNInputArcInput[];
  outputArcs: SDCPNOutputArcInput[];
  x: number;
  y: number;
  /** @default "predicate" */
  lambdaType?: "predicate" | "stochastic";
  /** @default "" */
  lambdaCode?: string;
  /** @default "" */
  transitionKernelCode?: string;
};

/**
 * Pick the endpoint fields that are present, so normalized arcs carry exactly
 * the keys the input had (relevant for structural equality).
 */
function arcEndpointFields(arc: SDCPNArcEndpointInput): SDCPNArcEndpointInput {
  const fields: SDCPNArcEndpointInput = {};
  if (arc.placeId !== undefined) {
    fields.placeId = arc.placeId;
  }
  if (arc.endpoint !== undefined) {
    fields.endpoint = arc.endpoint;
  }
  return fields;
}

/**
 * Fill plain-net defaults into an {@link SDCPNInput} to produce a canonical
 * {@link SDCPN}, and say what was done to its ids. Idempotent: an
 * already-complete `SDCPN` comes back as an equivalent value, with no
 * migration.
 *
 * Optional output fields (`dynamics`, `capacity`, `isPort`, `portDirection`, `visualizerCode`,
 * `showAsInitialState`, arc `placeId`/`endpoint`, `scenarios`, `metrics`, `constraints`, `components`,
 * `componentInstances`, `fusions`, `implementations`, `imports`) are only set when present on the input, so the result
 * matches the shape the editor itself produces (relevant for structural
 * dirty-tracking via `isSDCPNEqual`).
 *
 * A document of an older shape is brought to the current one first. One
 * saved before its components went by that name
 * ({@link migrateLegacyComponentKeys}), one saved when a fusion had an id
 * ({@link migrateLegacyFusions}), one saved before equations composed with an
 * arity ({@link migrateLegacyDynamics}), and one saved before ids were
 * readable ({@link migrateLegacyEntityIds}): each entity takes the name it
 * had as its id, and `idMigration` lists the id each had and has. A host that
 * keeps ids outside the document reads the new ones there.
 */
export function migrateSDCPN(rawInput: SDCPNInput): {
  sdcpn: SDCPN;
  /** Null where the document already had readable ids. */
  idMigration: EntityIdMigration | null;
} {
  const { document, migration } = migrateLegacyEntityIds(
    migrateLegacyDynamics(
      migrateLegacyFusions(migrateLegacyComponentKeys(rawInput)),
    ),
  );
  // No entity is written as it was before ids were readable any more, which
  // the type of the document cannot say.
  const input = document as CurrentSDCPNInput;
  const result: SDCPN = {
    places: input.places.map((place) => {
      const normalized: SDCPN["places"][number] = {
        id: place.id,
        colorId: place.colorId ?? null,
        dynamicsEnabled: place.dynamicsEnabled ?? false,
        x: place.x,
        y: place.y,
      };
      if (place.description !== undefined) {
        normalized.description = place.description;
      }
      if (place.dynamics !== undefined) {
        normalized.dynamics = place.dynamics;
      }
      if (place.capacity !== undefined) {
        normalized.capacity = place.capacity;
      }
      if (place.isPort !== undefined) {
        normalized.isPort = place.isPort;
      }
      if (place.portDirection !== undefined) {
        normalized.portDirection = place.portDirection;
      }
      if (place.visualizerCode !== undefined) {
        normalized.visualizerCode = place.visualizerCode;
      }
      if (place.showAsInitialState !== undefined) {
        normalized.showAsInitialState = place.showAsInitialState;
      }
      return normalized;
    }),
    transitions: input.transitions.map((transition) => {
      const normalized: SDCPN["transitions"][number] = {
        id: transition.id,
        inputArcs: transition.inputArcs.map((arc): InputArc => ({
          ...arcEndpointFields(arc),
          weight: arc.weight ?? 1,
          type: arc.type ?? "standard",
        })),
        outputArcs: transition.outputArcs.map((arc): OutputArc => ({
          ...arcEndpointFields(arc),
          weight: arc.weight ?? 1,
        })),
        lambdaType: transition.lambdaType ?? "predicate",
        lambdaCode: transition.lambdaCode ?? "",
        transitionKernelCode: transition.transitionKernelCode ?? "",
        x: transition.x,
        y: transition.y,
      };
      if (transition.description !== undefined) {
        normalized.description = transition.description;
      }
      if (transition.metadata !== undefined) {
        normalized.metadata = transition.metadata;
      }
      return normalized;
    }),
    types: input.types ?? [],
    parameters: input.parameters ?? [],
    differentialEquations: input.differentialEquations ?? [],
  };

  if (input.description !== undefined) {
    result.description = input.description;
  }
  if (input.metadata !== undefined) {
    result.metadata = input.metadata;
  }
  if (input.scenarios !== undefined) {
    result.scenarios = input.scenarios;
  }
  if (input.metrics !== undefined) {
    result.metrics = input.metrics;
  }
  if (input.constraints !== undefined) {
    result.constraints = input.constraints;
  }
  if (input.imports !== undefined) {
    result.imports = input.imports;
  }
  if (input.components !== undefined) {
    result.components = input.components;
  }
  if (input.componentInstances !== undefined) {
    result.componentInstances = input.componentInstances;
  }
  if (input.fusions !== undefined) {
    result.fusions = input.fusions;
  }
  if (input.implementations !== undefined) {
    result.implementations = input.implementations;
  }

  return { sdcpn: result, idMigration: migration };
}

/**
 * Fill plain-net defaults into an {@link SDCPNInput} to produce a canonical
 * {@link SDCPN}, bringing a document of an older shape to the current one.
 * {@link migrateSDCPN} does the same and says what happened to the ids.
 */
export const normalizeSDCPN = (input: SDCPNInput): SDCPN =>
  migrateSDCPN(input).sdcpn;
