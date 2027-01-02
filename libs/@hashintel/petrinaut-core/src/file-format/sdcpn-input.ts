import { canonicalizePetrinautIds } from "../document/petrinaut-id";
import { migrateLegacyComponentKeys } from "./legacy/migrate-legacy-component-keys";
import { migrateLegacyDynamics } from "./legacy/migrate-legacy-dynamics";
import { migrateLegacyNameKeys } from "./legacy/migrate-legacy-name-keys";
import {
  normalizeEntityNames,
  type EntityNameChanges,
} from "./normalize-entity-names";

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
  NetVisualizer,
  OutputArc,
  Parameter,
  Place,
  PortDirection,
  Scenario,
  SDCPN,
  Transition,
} from "../types/sdcpn";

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
 */
export type SDCPNInput = {
  description?: string;
  metadata?: SDCPN["metadata"];
  places: SDCPNPlaceInput[];
  transitions: SDCPNTransitionInput[];
  /** @default [] */
  types?: Color[];
  /** @default [] */
  parameters?: Parameter[];
  /** @default [] */
  differentialEquations?: DifferentialEquation[];
  scenarios?: Scenario[];
  metrics?: Metric[];
  imports?: Import[];
  constraints?: ModelConstraint[];
  components?: Component[];
  componentInstances?: ComponentInstance[];
  fusions?: Fusion[];
  implementations?: DefaultImplementation[];
  visualizers?: NetVisualizer[];
};

export type SDCPNPlaceInput = {
  id: ID;
  name: string;
  title?: string;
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
  name: string;
  title?: string;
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
 * {@link SDCPN}. Idempotent: normalizing an already-complete `SDCPN` returns an
 * equivalent value.
 *
 * Optional output fields (`dynamics`, `capacity`, `isPort`, `portDirection`, `visualizerCode`,
 * `showAsInitialState`, arc `placeId`/`endpoint`, `scenarios`, `metrics`, `constraints`, `components`,
 * `componentInstances`, `fusions`, `implementations`, `imports`) are only set when present on the input, so the result
 * matches the shape the editor itself produces (relevant for structural
 * dirty-tracking via `isSDCPNEqual`). Entity ids and the references to them
 * are converted to Petrinaut ids with {@link canonicalizePetrinautIds}.
 *
 * A net saved before equations composed with an arity is brought to the
 * current shape first ({@link migrateLegacyDynamics}): stored data may still
 * link an equation from the place and omit the equation's arity. So is one
 * saved before its components went by that name
 * ({@link migrateLegacyComponentKeys}), and one saved before a parameter's
 * `variableName` was its `name` ({@link migrateLegacyNameKeys}).
 *
 * Last, every name is brought to the rule of its kind and made the only one
 * of its namespace ({@link normalizeEntityNames}). No id changes, so what a
 * host stored against an id still finds its entity. `nameChanges` lists the
 * entities that took another name and the code that could not follow, and
 * is null where every name stood.
 */
export function migrateSDCPN(rawInput: SDCPNInput): {
  sdcpn: SDCPN;
  nameChanges: EntityNameChanges | null;
} {
  const input = migrateLegacyDynamics(
    migrateLegacyNameKeys(migrateLegacyComponentKeys(rawInput)),
  );
  const result: SDCPN = {
    places: input.places.map((place) => {
      const normalized: SDCPN["places"][number] = {
        id: place.id,
        name: place.name,
        ...(place.title === undefined ? {} : { title: place.title }),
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
        name: transition.name,
        ...(transition.title === undefined ? {} : { title: transition.title }),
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
  if (input.visualizers !== undefined) {
    result.visualizers = input.visualizers;
  }

  return normalizeEntityNames(canonicalizePetrinautIds(result));
}

/**
 * The document {@link migrateSDCPN} gives, for a caller that has no use for
 * what happened to the names.
 */
export const normalizeSDCPN = (input: SDCPNInput): SDCPN =>
  migrateSDCPN(input).sdcpn;
