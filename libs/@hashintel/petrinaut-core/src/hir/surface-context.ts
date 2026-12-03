/**
 * Surface contexts describe the model-derived environment a piece of user
 * code executes in: which parameters exist, which places deliver tokens (and
 * with which attributes), and what shape the result must have.
 *
 * They are consumed by the HIR type checker, lint rules and the buffer-ABI
 * emitters. Lowering and generic JS emission work without a context so they
 * stay usable where the SDCPN is not available (e.g. isolated tests).
 *
 * ## Slot layout invariant (buffer ABI)
 *
 * `inputSlots` lists one entry per **colored, non-inhibitor input arc whose
 * color has at least one element**, in arc order — this must match the
 * engine's `inputPlacesWithTokenValues` filter (`dimensions > 0 && arcType
 * !== "inhibitor"`, see `compute-possible-transition.ts`). Each entry
 * occupies `tokenCount` (arc weight) consecutive token slots. `outputSlots`
 * lists colored output arcs in arc order (including zero-element colors,
 * which occupy no floats but must still be produced by kernels).
 *
 * When several arcs reference the same place, the runtime `input` object
 * keeps the LAST arc's tokens (object key overwrite) — both the merged
 * `inputPlaces` bindings and name-based slot resolution follow that rule.
 *
 * `inputCounts` is wider than the slots: every input arc, of any type and
 * any colour, makes its place's live token count readable as
 * `input.<name>.count`. Counts are passed per arc, in `transition.inputArcs`
 * order, which matches the engine's `CompiledTransition.inputPlaces`.
 */
import { getArcEndpoint } from "../document/arc-endpoints";
import {
  DEFAULT_PETRINAUT_EXTENSIONS,
  getEffectiveTransitionLambdaType,
  getTransitionLogicAvailability,
  type PetrinautExtensionSettings,
} from "../extensions/extensions";
import {
  createArcTokenTypeResolver,
  type ArcTokenTypeResolver,
} from "./arc-token-type";

import type {
  Color,
  ColorElementType,
  ComponentInstance,
  ComponentReference,
  DifferentialEquation,
  InputArc,
  OutputArc,
  Parameter,
  Place,
  ScenarioParameter,
  SDCPN,
  Transition,
} from "../types/sdcpn";

/** The net a transition/differential equation belongs to (root or component). */
export type HirNetScope = {
  places: Place[];
  parameters: Parameter[];
  /**
   * The net's token types: a place and a differential equation of the net
   * name one of these by id. Absent, the root net's.
   */
  types?: Color[];
  componentInstances?: ComponentInstance[];
};

export type HirParameterInfo = {
  /** The identifier used in user code (`parameters.<name>`): the
   * parameter's id. */
  name: string;
  type: ColorElementType;
};

export type HirTokenElementInfo = {
  /** What code reads the attribute by (`token.<name>`): the attribute's id. */
  name: string;
  type: ColorElementType;
};

/** A place, as seen from a transition through its arcs (merged by name). */
export type HirPlaceBinding = {
  /** The object key in user code: the place's id (scoped
   * `Instance::Port` for component ports). */
  name: string;
  /** The id of the place's token type, in the net that holds the place. */
  colorId: string;
  /**
   * For a port of a component instance: the component whose token type
   * `colorId` names. Absent, the type is one of the net the code belongs to.
   */
  colorComponent?: ComponentReference;
  elements: HirTokenElementInfo[];
  /** Number of tokens delivered/produced (arc weight; last arc wins for
   * duplicate names, matching runtime object-key overwrite). */
  tokenCount: number;
};

/**
 * A place an input arc connects to the transition, readable as
 * `input.<name>.count` (see module doc).
 */
export type HirInputPlaceCount = {
  /** The place's id, the key in `input` (last arc wins for duplicates). */
  name: string;
  /** Index of that arc in `transition.inputArcs`: the engine passes the
   * place's count at this position of the `inputCounts` argument. */
  arcIndex: number;
};

/**
 * One arc's worth of token slots in the buffer ABI (see module doc).
 * `slotStart` is the index of the arc's first token slot.
 */
export type HirArcSlot = {
  name: string;
  /** The id of the place's token type, in the net that holds the place. */
  colorId: string;
  /** See `HirPlaceBinding.colorComponent`. */
  colorComponent?: ComponentReference;
  elements: HirTokenElementInfo[];
  tokenCount: number;
  slotStart: number;
};

export type HirDynamicsContext = {
  surface: "dynamics";
  parameters: HirParameterInfo[];
  /** Attributes of the color the differential equation is attached to. */
  elements: HirTokenElementInfo[];
  /**
   * The equation's arity (`DifferentialEquation.arity`): the function takes
   * a tuple of exactly this many tokens, which a bare body reads as `token`
   * (arity 1) or `tokens`, and the result is one record (arity 1) or an
   * array of `arity` records.
   */
  arity: number;
};

export type HirLambdaContext = {
  surface: "lambda";
  parameters: HirParameterInfo[];
  inputPlaces: HirPlaceBinding[];
  /** Buffer-ABI input slot layout (see module doc). */
  inputSlots: HirArcSlot[];
  /** Every input-arc place, for `input.<name>.count` (see module doc). */
  inputCounts: HirInputPlaceCount[];
  lambdaType: "predicate" | "stochastic";
  /**
   * What `metrics.<name>` reads: the metrics of the model and the root net
   * they are computed on. Null for a transition of a component, which reads
   * no metric: a component does not know the model it is used in.
   */
  metricContext?: HirMetricContext | null;
};

export type HirKernelContext = {
  surface: "kernel";
  parameters: HirParameterInfo[];
  inputPlaces: HirPlaceBinding[];
  /** Buffer-ABI input slot layout (see module doc). */
  inputSlots: HirArcSlot[];
  /** Every input-arc place, for `input.<name>.count` (see module doc). */
  inputCounts: HirInputPlaceCount[];
  outputPlaces: HirPlaceBinding[];
  /** Buffer-ABI output slot layout: colored output arcs in arc order. */
  outputSlots: HirArcSlot[];
  /** Whether the stochasticity extension is enabled (Distribution allowed). */
  stochasticity: boolean;
  /** What `metrics.<name>` reads — see `HirLambdaContext.metricContext`. */
  metricContext?: HirMetricContext | null;
};

/** One root-net place as seen by metric code (`state.places.<name>`). */
export type HirMetricPlaceInfo = {
  name: string;
  /** Attributes of the place's color; empty for uncolored places (they still
   * expose `count` and an empty-record `tokens` array). */
  elements: HirTokenElementInfo[];
};

/** A metric of the model, as the code that reads it by its id finds it. */
export type HirMetricSource = {
  name: string;
  /** The metric's own code, compiled where a read of it is resolved. */
  code: string;
};

export type HirMetricContext = {
  surface: "metric";
  /** Root-net parameters, read ambiently in metric code as
   * `parameters.<name>`. Empty when the parameters extension is disabled.
   * Scenario parameters are deliberately not exposed to metrics. */
  parameters: HirParameterInfo[];
  /** ALL places of the root net, keyed by id (last one wins for
   * duplicates, matching the runtime object-key overwrite). */
  places: HirMetricPlaceInfo[];
  /**
   * What the body must return: a number (a metric, the default) or a
   * boolean (a state constraint — a metric-shaped condition).
   */
  expected?: "real" | "boolean";
  /**
   * Every metric of the model, read as `metrics.<name>` (last name wins for
   * duplicates). Absent where the model's metrics are not known.
   */
  metrics?: HirMetricSource[];
};

/** One scenario parameter, read in scenario code as `scenario.<name>`: its id. */
export type HirScenarioParameterInfo = {
  name: string;
  type: ScenarioParameter["type"];
};

/**
 * Context for one scenario expression: a parameter override or an uncoloured
 * place's initial token count. `parameters` and `scenario` are ambient.
 */
export type HirScenarioExpressionContext = {
  surface: "scenario-expression";
  parameters: HirParameterInfo[];
  scenarioParameters: HirScenarioParameterInfo[];
  /** What the expression must produce. */
  expected: "real" | "integer" | "boolean";
};

/** One place as seen by scenario code-mode initial state. */
export type HirScenarioPlaceInfo = {
  name: string;
  /** Coloured places take token-record arrays; uncoloured ones a count. */
  colored: boolean;
  elements: HirTokenElementInfo[];
};

/**
 * Context for a scenario's code-mode initial state: a bare body returning a
 * record keyed by place id. `parameters` and `scenario` are ambient.
 */
export type HirScenarioCodeContext = {
  surface: "scenario-code";
  parameters: HirParameterInfo[];
  scenarioParameters: HirScenarioParameterInfo[];
  /** ALL places keyed by id (last one wins for duplicates, matching the
   * runtime's lookup). */
  places: HirScenarioPlaceInfo[];
};

/**
 * Context for one place's visualizer: `tokens` carries the place's colour
 * attributes (`null` for an uncoloured place, whose tokens carry none and
 * can only be counted), and `parameters` the net's parameters.
 */
export type HirVisualizerContext = {
  surface: "visualizer";
  parameters: HirParameterInfo[];
  elements: HirTokenElementInfo[] | null;
};

export type HirSurfaceContext =
  | HirDynamicsContext
  | HirLambdaContext
  | HirKernelContext
  | HirMetricContext
  | HirScenarioExpressionContext
  | HirScenarioCodeContext
  | HirVisualizerContext;

/** The contexts of code that lowers to an `HirFunction`. A visualizer's
 * context types only the expressions inside its view HIR. */
export type HirFunctionContext = Exclude<
  HirSurfaceContext,
  HirVisualizerContext
>;

const SCOPE_SEPARATOR = "::";

function toParameterInfos(parameters: Parameter[]): HirParameterInfo[] {
  return parameters.map((parameter) => ({
    name: parameter.id,
    type: parameter.type,
  }));
}

/**
 * The name code reads the place an arc points at by — must match the
 * property keys generated for the LSP `Input`/`Output` types and the runtime
 * `input` objects: the place's id, or `<instance id>::<port id>` for a
 * component port.
 */
function getArcPlaceName(arc: InputArc | OutputArc): string {
  const endpoint = getArcEndpoint(arc);

  if (endpoint.kind === "place") {
    return endpoint.placeId;
  }

  return endpoint.componentInstanceId + SCOPE_SEPARATOR + endpoint.portPlaceId;
}

type ArcCollection = {
  /** Merged by place name; last arc wins (runtime key-overwrite parity). */
  bindings: HirPlaceBinding[];
  /** Per-arc slots in arc order (engine filter applied). */
  slots: HirArcSlot[];
};

function collectArcs(
  arcs: (InputArc | OutputArc)[],
  resolveArcPlace: ArcTokenTypeResolver,
  extensions: PetrinautExtensionSettings,
  options: { includeZeroElementColors: boolean },
): ArcCollection {
  const bindings = new Map<string, HirPlaceBinding>();
  const slots: HirArcSlot[] = [];
  let slotStart = 0;

  for (const arc of arcs) {
    if ("type" in arc && arc.type === "inhibitor") {
      continue;
    }
    const resolved = resolveArcPlace(arc);
    // The type of the place, read in the net that holds the place.
    const color = extensions.colors ? resolved?.tokenType : undefined;
    if (!resolved || !color) {
      continue;
    }
    if (color.elements.length === 0 && !options.includeZeroElementColors) {
      continue;
    }

    const name = getArcPlaceName(arc);
    const tokenType = {
      colorId: color.id,
      ...(resolved.component ? { colorComponent: resolved.component } : {}),
      elements: color.elements.map((element) => ({
        name: element.id,
        type: element.type,
      })),
    };

    // Last arc with a given name wins, matching the runtime's object-key
    // overwrite when building `input`.
    bindings.set(name, {
      name,
      ...tokenType,
      tokenCount: arc.weight,
    });

    slots.push({
      name,
      ...tokenType,
      tokenCount: arc.weight,
      slotStart,
    });
    slotStart += arc.weight;
  }

  return { bindings: [...bindings.values()], slots };
}

/**
 * Every place an input arc connects to the transition, by the name code
 * reads it by (last arc wins), with the index of that arc. Inhibitor arcs and uncoloured places
 * count too: their tokens are not delivered, but their count is readable.
 */
function collectInputCounts(
  arcs: InputArc[],
  resolveArcPlace: ArcTokenTypeResolver,
): HirInputPlaceCount[] {
  const byName = new Map<string, HirInputPlaceCount>();
  for (const [arcIndex, arc] of arcs.entries()) {
    if (!resolveArcPlace(arc)) {
      continue;
    }
    const name = getArcPlaceName(arc);
    byName.delete(name);
    byName.set(name, { name, arcIndex });
  }
  return [...byName.values()];
}

/**
 * The token types of one net by id, the last one winning for a duplicate:
 * none while the colours extension is off. An id is unique within its net
 * only, so the types of two nets are never indexed together. A place or an
 * equation names a type of the net that holds it.
 */
function indexTokenTypes(
  types: readonly Color[],
  extensions: PetrinautExtensionSettings,
): Map<string, Color> {
  return new Map(
    (extensions.colors ? types : []).map((color) => [color.id, color]),
  );
}

/** The resolver for the arcs of a transition of `net`. */
function createArcResolver(
  sdcpn: SDCPN,
  net: HirNetScope,
  extensions: PetrinautExtensionSettings,
): ArcTokenTypeResolver {
  return createArcTokenTypeResolver(sdcpn, net, {
    componentPortsEnabled: extensions.components,
  });
}

/**
 * Builds the context for a differential equation: its colour's attributes
 * and its arity. `null` when the equation has no colour or its net has no
 * colour of that id. Pass `net` when the equation belongs to a component
 * (its token types and its parameters apply).
 */
export function buildDynamicsContext(
  sdcpn: SDCPN,
  equation: Pick<DifferentialEquation, "colorId" | "arity">,
  extensions: PetrinautExtensionSettings = DEFAULT_PETRINAUT_EXTENSIONS,
  net: HirNetScope = sdcpn,
): HirDynamicsContext | null {
  const color = equation.colorId
    ? indexTokenTypes(net.types ?? sdcpn.types, extensions).get(
        equation.colorId,
      )
    : undefined;
  if (!color) {
    return null;
  }
  return {
    surface: "dynamics",
    parameters: toParameterInfos(extensions.parameters ? net.parameters : []),
    elements: color.elements.map((element) => ({
      name: element.id,
      type: element.type,
    })),
    arity: equation.arity,
  };
}

/**
 * Builds the context for a place's visualizer: the place's colour attributes
 * (or none for an uncoloured place) and the net's parameters. Pass `net`
 * when the place belongs to a component (its token types and its parameters
 * apply).
 */
export function buildVisualizerContext(
  sdcpn: SDCPN,
  place: Pick<Place, "colorId">,
  extensions: PetrinautExtensionSettings = DEFAULT_PETRINAUT_EXTENSIONS,
  net: HirNetScope = sdcpn,
): HirVisualizerContext {
  const color = place.colorId
    ? indexTokenTypes(net.types ?? sdcpn.types, extensions).get(place.colorId)
    : undefined;
  return {
    surface: "visualizer",
    parameters: toParameterInfos(extensions.parameters ? net.parameters : []),
    elements: color
      ? color.elements.map((element) => ({
          name: element.id,
          type: element.type,
        }))
      : null,
  };
}

/**
 * Builds the context for a metric: every place of the root net by its id.
 * Uncolored places (and places whose color has no elements) expose
 * `count` plus an empty-record `tokens` array. Root-net parameters are
 * exposed as ambient `parameters.<name>` reads (gated by the parameters
 * extension); scenario parameters are not available to metrics.
 */
export function buildMetricContext(
  sdcpn: SDCPN,
  extensions: PetrinautExtensionSettings = DEFAULT_PETRINAUT_EXTENSIONS,
  expected: "real" | "boolean" = "real",
): HirMetricContext {
  const colorById = indexTokenTypes(sdcpn.types, extensions);
  const placesByName = new Map<string, HirMetricPlaceInfo>();
  for (const place of sdcpn.places) {
    const color = place.colorId ? colorById.get(place.colorId) : undefined;
    placesByName.set(place.id, {
      name: place.id,
      elements: (color?.elements ?? []).map((element) => ({
        name: element.id,
        type: element.type,
      })),
    });
  }
  return {
    surface: "metric",
    parameters: toParameterInfos(extensions.parameters ? sdcpn.parameters : []),
    places: [...placesByName.values()],
    expected,
    metrics: (sdcpn.metrics ?? []).map(({ id, code }) => ({ name: id, code })),
  };
}

const metricContexts = new WeakMap<
  SDCPN,
  WeakMap<PetrinautExtensionSettings, HirMetricContext>
>();

/**
 * The metric context a transition of `net` reads `metrics.<name>` in: the
 * root net's, one object per model and settings so what is resolved for one
 * transition serves the next. Null for a transition of a component.
 */
function metricContextOf(
  sdcpn: SDCPN,
  extensions: PetrinautExtensionSettings,
  net: HirNetScope,
): HirMetricContext | null {
  if (net !== sdcpn) {
    return null;
  }
  let bySettings = metricContexts.get(sdcpn);
  if (!bySettings) {
    bySettings = new WeakMap();
    metricContexts.set(sdcpn, bySettings);
  }
  let context = bySettings.get(extensions);
  if (!context) {
    context = buildMetricContext(sdcpn, extensions);
    bySettings.set(extensions, context);
  }
  return context;
}

/**
 * Builds the context for a transition's lambda. Pass `net` when the
 * transition belongs to a component.
 */
export function buildLambdaContext(
  sdcpn: SDCPN,
  transition: Transition,
  extensions: PetrinautExtensionSettings = DEFAULT_PETRINAUT_EXTENSIONS,
  net: HirNetScope = sdcpn,
): HirLambdaContext {
  const availability = getTransitionLogicAvailability(
    transition,
    sdcpn,
    extensions,
    net,
  );
  const resolveArcPlace = createArcResolver(sdcpn, net, extensions);
  const { bindings, slots } = collectArcs(
    transition.inputArcs,
    resolveArcPlace,
    extensions,
    { includeZeroElementColors: false },
  );
  return {
    surface: "lambda",
    parameters: toParameterInfos(extensions.parameters ? net.parameters : []),
    inputPlaces: bindings,
    inputSlots: slots,
    inputCounts: collectInputCounts(transition.inputArcs, resolveArcPlace),
    lambdaType: getEffectiveTransitionLambdaType(transition, availability),
    metricContext: metricContextOf(sdcpn, extensions, net),
  };
}

function toScenarioParameterInfos(
  scenarioParameters: readonly ScenarioParameter[],
): HirScenarioParameterInfo[] {
  return scenarioParameters
    .filter((parameter) => parameter.id.trim() !== "")
    .map((parameter) => ({
      name: parameter.id,
      type: parameter.type,
    }));
}

/**
 * Builds the context for one scenario expression. Takes plain lists rather
 * than an SDCPN: scenario compilation receives net parameters and places as
 * arguments, not the full net.
 */
export function buildScenarioExpressionContext(
  netParameters: readonly Parameter[],
  scenarioParameters: readonly ScenarioParameter[],
  expected: HirScenarioExpressionContext["expected"],
): HirScenarioExpressionContext {
  return {
    surface: "scenario-expression",
    parameters: toParameterInfos([...netParameters]),
    scenarioParameters: toScenarioParameterInfos(scenarioParameters),
    expected,
  };
}

/**
 * Builds the context for a scenario's code-mode initial state. Places are
 * keyed by id; a later place with the same id wins, matching the runtime's
 * lookup.
 */
export function buildScenarioCodeContext(
  netParameters: readonly Parameter[],
  scenarioParameters: readonly ScenarioParameter[],
  places: readonly Place[],
  types: readonly Color[],
): HirScenarioCodeContext {
  const colorById = new Map(types.map((color) => [color.id, color]));
  const placesByName = new Map<string, HirScenarioPlaceInfo>();
  for (const place of places) {
    const color = place.colorId ? colorById.get(place.colorId) : undefined;
    placesByName.set(place.id, {
      name: place.id,
      colored: color !== undefined,
      elements: (color?.elements ?? []).map((element) => ({
        name: element.id,
        type: element.type,
      })),
    });
  }
  return {
    surface: "scenario-code",
    parameters: toParameterInfos([...netParameters]),
    scenarioParameters: toScenarioParameterInfos(scenarioParameters),
    places: [...placesByName.values()],
  };
}

/**
 * Builds the context for a transition's kernel. Pass `net` when the
 * transition belongs to a component.
 */
export function buildKernelContext(
  sdcpn: SDCPN,
  transition: Transition,
  extensions: PetrinautExtensionSettings = DEFAULT_PETRINAUT_EXTENSIONS,
  net: HirNetScope = sdcpn,
): HirKernelContext {
  const resolveArcPlace = createArcResolver(sdcpn, net, extensions);
  const inputs = collectArcs(
    transition.inputArcs,
    resolveArcPlace,
    extensions,
    { includeZeroElementColors: false },
  );
  const outputs = collectArcs(
    transition.outputArcs,
    resolveArcPlace,
    extensions,
    // Zero-element colored outputs still require a (token-count-sized) entry
    // in the kernel result, they just carry no attribute floats.
    { includeZeroElementColors: true },
  );
  return {
    surface: "kernel",
    parameters: toParameterInfos(extensions.parameters ? net.parameters : []),
    inputPlaces: inputs.bindings,
    inputSlots: inputs.slots,
    inputCounts: collectInputCounts(transition.inputArcs, resolveArcPlace),
    outputPlaces: outputs.bindings,
    outputSlots: outputs.slots,
    stochasticity: extensions.stochasticity,
    metricContext: metricContextOf(sdcpn, extensions, net),
  };
}
