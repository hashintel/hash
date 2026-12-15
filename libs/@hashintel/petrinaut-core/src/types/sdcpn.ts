/**
 * @layerRoot core.types
 * @role The canonical TypeScript types describing an SDCPN document
 */

/**
 * An entity id: a lowercase UUID (see `isPetrinautId`). Documents written
 * with other ids are converted when they load (see `canonicalizePetrinautIds`).
 *
 * An object of a net carries three fields that say what it is. Its `id`
 * never changes: arcs, references, selection and actions use it. Its `name`
 * is what code and exported files call it, in the form its kind takes (see
 * `validation/entity-name.ts`) and unique in its scope. Its `title` is
 * optional free text for readers, which no code reads.
 */
export type ID = string;

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

/** The element types whose values need nothing but the type's name to be read. */
export type ScalarElementType =
  | "real"
  | "integer"
  | "boolean"
  | "uuid"
  | "string";

export type ColorElementType = ScalarElementType | "enum";

/**
 * One value of an enum. Code and stored token values call it by `name`;
 * `title` is free text for readers. Its position in the list is its ordinal,
 * which is what a frame buffer stores.
 */
export type EnumValue = {
  id: ID;
  /** What code writes, as the string `"<name>"`, in PascalCase and unique in its enum. */
  name: string;
  title?: string;
};

/**
 * One typed attribute of a coloured token.
 *
 * An `enum` attribute takes one of a fixed list of values. It says which in
 * one of two ways, never both: `values` lists them on the attribute itself,
 * and `enumId` names an enum of the same net (an entry of `enums`), which
 * several attributes can share. `inlineEnums` replaces the second form with
 * the first, so code that computes reads `values` alone.
 */
export type ColorElement = {
  id: ID;
  /** What code reads the attribute by, in snake_case and unique in its type. */
  name: string;
  type: ColorElementType;
  /** For an `enum` attribute that lists its own values: those values, in order. */
  values?: EnumValue[];
  /** For an `enum` attribute that takes the values of an enum of its net: that enum's id. */
  enumId?: ID;
};

/**
 * A list of values that the `enum` attributes of a net can share: an entry
 * of `enums`. An attribute names it through `enumId`. Its first value is the
 * default of every such attribute.
 */
export type EnumDefinition = {
  id: ID;
  /** What a file names the enum by, in PascalCase and unique among the enums of its net. */
  name: string;
  title?: string;
  description?: string;
  values: EnumValue[];
};

/**
 * Runtime value of one token attribute. `uuid` elements are represented as a
 * single `bigint` (0 ≤ v < 2^128) at runtime; at rest (documents, scenario
 * JSON) they are stored as canonical lowercase 36-character strings.
 * `string` elements are plain JS strings everywhere; frame buffers store
 * them as 64-bit references into a per-run string pool (see
 * `tokens/string-pool.ts`). `enum` elements are the name of their value, a
 * JS string, everywhere but in a frame buffer, which stores the value's
 * ordinal in one byte.
 */
export type TokenAttributeValue = number | boolean | bigint | string;

export type TokenRecord = Record<string, TokenAttributeValue>;

export type InputArcType = "standard" | "inhibitor" | "read";

export type PlaceArcEndpoint = {
  kind: "place";
  placeId: ID;
};

export type ComponentPortArcEndpoint = {
  kind: "componentPort";
  /** ID of the component instance in the net containing the transition. */
  componentInstanceId: ID;
  /** ID of a port place inside the component the instance instantiates. */
  portPlaceId: ID;
};

export type ArcEndpoint = PlaceArcEndpoint | ComponentPortArcEndpoint;

/** How a component uses one of its ports; see `Place.portDirection`. */
export type PortDirection = "in" | "out" | "inout";

/**
 * One member of a fusion: a place of the net the fusion belongs to, or a port
 * of one of that net's component instances. The same shape an arc uses to
 * name the place it touches, so the helpers in `document/arc-endpoints.ts` apply.
 */
export type FusionMember = ArcEndpoint;

/**
 * A fusion set: its members are one place when the net runs. A token put into
 * any member is in every member, and a transition anywhere in the composition
 * that reads or writes one of them reads or writes the fused place.
 *
 * At most one member is a place of the net itself, the anchor, which gives
 * the fused place its id, initial marking and visualizer; the others are
 * ports of the net's component instances. Members agree on their token type,
 * capacity and dynamics, which `checkFusions` verifies.
 */
export type Fusion = {
  id: ID;
  members: FusionMember[];
};

type ArcEndpointReference = {
  /**
   * Legacy shorthand for a normal place endpoint. New code should prefer
   * `endpoint: { kind: "place", placeId }`, but this remains supported for
   * existing files and examples.
   */
  placeId?: ID;
  endpoint?: ArcEndpoint;
};

export type InputArc = ArcEndpointReference & {
  weight: number;
  type: InputArcType;
};

export type OutputArc = ArcEndpointReference & {
  weight: number;
};

export type Transition = {
  id: ID;
  name: string;
  title?: string;
  description?: string;
  /** Host-defined data, opaque to Petrinaut. */
  metadata?: Record<string, JsonValue>;
  inputArcs: InputArc[];
  outputArcs: OutputArc[];
  lambdaType: "predicate" | "stochastic";
  lambdaCode: string;
  transitionKernelCode: string;
  // UI positioning
  x: number;
  y: number;
};

/** One term of a place's composed dynamics (see `Place.dynamics`). */
export type PlaceDynamicsTerm = {
  differentialEquationId: ID;
};

export type Place = {
  id: ID;
  name: string;
  title?: string;
  description?: string;
  colorId: null | ID;
  /** Whether the place's `dynamics` run; the list is kept while off. */
  dynamicsEnabled: boolean;
  /**
   * The differential equations composed into the place's dynamics, in
   * application order, each over the place's colour. A token's derivative is
   * the sum of every term's contribution: an equation of arity `n`
   * contributes one record per unordered combination of `n` distinct tokens
   * that contains the token (see `DifferentialEquation.arity`). Absent means
   * no dynamics.
   */
  dynamics?: PlaceDynamicsTerm[];
  /**
   * Optional maximum number of tokens this place will hold.
   *
   * A transition whose firing would take this place past its capacity is not
   * enabled — the same way a transition without enough input tokens is not
   * enabled — so a full place blocks the transitions that feed it and the limit
   * is never exceeded. Evaluated on the net change per firing, so a transition
   * that both consumes from and produces into this place is not blocked by its
   * own output.
   *
   * `null` or absent means unbounded.
   */
  capacity?: number | null;
  /** When true, this place is a port on the instances of its component. */
  isPort?: boolean;
  /**
   * The direction a port promises, seen from the component: `in` is only
   * consumed by the component's transitions, `out` only produced into, and
   * `inout` both, as a shared resource pool is. Absent, the direction is read
   * off the component's arcs. The checks report a port used against its
   * promise, and a fusion that leaves a flow without a producer or a consumer.
   */
  portDirection?: PortDirection;
  visualizerCode?: string;
  showAsInitialState?: boolean;
  // UI positioning
  x: number;
  y: number;
};

export type Color = {
  id: ID;
  name: string;
  title?: string;
  description?: string;
  iconSlug: string; // e.g., "circle", "square"
  displayColor: string; // e.g., "#FF0000"
  elements: ColorElement[];
};

export type Parameter = {
  id: ID;
  /** What code reads the parameter by, as `parameters.<name>`, in snake_case. */
  name: string;
  title?: string;
  type: "real" | "integer" | "boolean";
  defaultValue: string;
};

export type DifferentialEquation = {
  id: ID;
  name: string;
  title?: string;
  colorId: ID | null;
  code: string;
  /**
   * How many tokens the equation couples, a positive integer `n`. With an
   * arity of 1 the code sees that token as `token` and returns its
   * derivative record. Above that it sees `tokens`, a tuple of exactly `n`
   * tokens of the colour, and returns an array of `n` records, one per
   * token in order. The simulator applies it to every
   * unordered combination of `n` distinct tokens of the place, in index
   * order, and sums the contributions.
   */
  arity: number;
};

// -- Ad-hoc scenario definitions ---------------------------------------------
//
// The editing state of the ad-hoc scenario form. A persisted scenario may
// carry one of these as its initial state, which makes the shapes document
// types; the behaviour around them (transitions, actions, synthesis) lives
// in `scenario/ad-hoc/`.

/** Optimization settings for one Optimize toggle, kept while toggled off. */
export type AdHocOptimizeSettings = {
  /** Lower bound; an expression that must resolve to a constant. */
  min: string;
  /** Upper bound; an expression that must resolve to a constant. */
  max: string;
  scale: "linear" | "log";
  /** Integer domains only; an expression resolving to a positive integer. */
  step?: string;
};

/**
 * One value-carrying slot. `expression` is always kept, so toggling Optimize
 * on and off never destroys what the user typed.
 */
export type AdHocValue = {
  expression: string;
  /** Non-null while the Optimize toggle is on. */
  optimize: AdHocOptimizeSettings | null;
  /**
   * The settings from the last time Optimize was on, kept while it is off so
   * toggling it back restores the previous bounds. Ignored by synthesis.
   */
  retainedOptimize?: AdHocOptimizeSettings;
};

export type AdHocVariable = AdHocValue & {
  /**
   * A bare JavaScript identifier. Top-level Variables are referenced as
   * `scenario.<name>`; per-place Variables by the bare name.
   */
  name: string;
  /**
   * The same types a scenario parameter declares. A ratio is a real between
   * 0 and 1: an exposed ratio's default and an optimized ratio's bounds are
   * checked against that range at synthesis.
   */
  type: "real" | "integer" | "boolean" | "ratio";
  /**
   * Exposed as a scenario parameter (top-level Variables only): the
   * synthesized scenario declares a parameter named after the Variable,
   * defaulting to the expression's value — which must resolve to a
   * constant — and the Variable reads that parameter at run time, so
   * consumers adjust it per run. When the same Variable is also optimized
   * in an optimization synthesis, Optimize wins and no exposed parameter
   * is emitted.
   */
  exposed?: boolean;
};

/**
 * One spreadsheet row. A fixed row emits one token. A dynamic ("template")
 * row emits its count's worth of tokens, the cells evaluated once per `i`;
 * the count may itself be optimized. The kinds mix freely within a place and
 * cycle from the row gutter: Fixed → Dynamic → count-Optimized → Fixed.
 */
export type AdHocRow =
  | {
      kind: "fixed";
      cells: AdHocValue[];
      /** The count from the row's last dynamic stint, restored on cycling. */
      retainedCount?: AdHocValue;
    }
  | { kind: "template"; count: AdHocValue; cells: AdHocValue[] };

export type AdHocColouredPlace = {
  kind: "coloured";
  variables: AdHocVariable[];
  rows: AdHocRow[];
  /**
   * Shared column values, keyed by colour element name. A shared column's
   * value supersedes every cell in that column: the cells' own states are
   * kept (so un-sharing restores them exactly) but not evaluated and not
   * emitted as parameters while the share is in place.
   */
  sharedColumns: Record<string, AdHocValue>;
  /**
   * Shared values from columns that were un-shared, kept so re-sharing
   * restores the most recent shared value. Ignored by synthesis.
   */
  retainedSharedColumns?: Record<string, AdHocValue>;
};

export type AdHocUncolouredPlace = {
  kind: "uncoloured";
  /** Token count for the place. */
  count: AdHocValue;
};

export type AdHocPlaceState = AdHocColouredPlace | AdHocUncolouredPlace;

export type AdHocNetParameter = AdHocValue & {
  /** `Parameter.id` of the net parameter this entry overrides. */
  parameterId: string;
};

export type AdHocScenarioState = {
  /**
   * Top-level Variables, referenced as `scenario.<name>`; they stand in for
   * scenario parameters in this form.
   */
  variables: AdHocVariable[];
  /** Overrides for net parameters; empty expression keeps the default. */
  netParameters: AdHocNetParameter[];
  /** Keyed by `Place.id`; places absent here keep the canvas marking. */
  places: Record<string, AdHocPlaceState>;
};

/**
 * A parameter scoped to a specific scenario (distinct from net-level Parameters).
 */
export type ScenarioParameter = {
  id: ID;
  /** What code reads it by, as `scenario.<name>`, in snake_case and unique in its scenario. */
  name: string;
  type: "real" | "integer" | "boolean" | "ratio";
  default: number;
};

/**
 * A scenario defines a reusable configuration for simulating an SDCPN.
 *
 * It can introduce its own parameters, override values of existing net-level
 * parameters, and specify the initial token state for each place.
 */
export type Scenario = {
  id: ID;
  name: string;
  title?: string;
  description?: string;
  /** Parameters that only exist within this scenario. */
  scenarioParameters: ScenarioParameter[];
  /**
   * Overrides for existing net-level parameters.
   * Keys are parameter IDs from the SDCPN; values are concrete values or
   * expressions (expression support will be added later).
   */
  parameterOverrides: Record<ID, string>;
  /**
   * Initial token state definition. Either per-place expressions or a single
   * code block that returns an object mapping place names to token arrays.
   */
  initialState:
    | {
        /**
         * Per-place initial state. Values are either:
         * - `string`: expression for uncolored places (evaluates to token count)
         * - token data rows for colored places (rows × elements). Row values
         *   are numbers/booleans; `uuid` columns are stored as canonical
         *   lowercase UUID strings so documents stay JSON-serializable.
         */
        type: "per_place";
        content: Record<ID, string | (number | boolean | string)[][]>;
      }
    | {
        /** Single code block that returns the full initial state object. */
        type: "code";
        content: string;
      }
    | {
        /**
         * An ad-hoc definition authored with the in-app form: expressions per
         * cell, Variables at two scopes, dynamic rows, shared columns. The
         * scenario's `scenarioParameters` (from exposed Variables) and
         * `parameterOverrides` (from the definition's parameter entries) are
         * DERIVED from this state on save and stay authoritative for
         * compilation; the stored state is the editable source. Compilation
         * synthesizes the initial state to code-mode source.
         */
        type: "adhoc";
        content: AdHocScenarioState;
      };
};

/** What every metric has, whatever it is written in. */
type MetricFields = {
  id: ID;
  name: string;
  title?: string;
  description?: string;
};

/**
 * A metric written in the expression language: one formula over the places,
 * parameters and other metrics of the root net that gives a number at one
 * instant of a run.
 */
export type ExpressionMetric = MetricFields & {
  /** The formula, as text of the expression language. Empty until one is written. */
  expression: string;
  code?: never;
};

/**
 * A metric written in TypeScript, as nets held them before metrics were
 * expressions. It runs like any other and is read by its name. The editor
 * shows it and writes none.
 */
export type TypeScriptMetric = MetricFields & {
  /**
   * Function body invoked with `state` in scope. Must `return` a number.
   * `state.places.<Name>` exposes `count` and a typed `tokens` array per
   * place; the body is compiled through the HIR (`buildMetricContext`).
   */
  code: string;
  expression?: never;
};

/**
 * A metric gives one number from the state of a run, plotted over time on
 * the timeline chart. It holds an expression, or TypeScript where the net was
 * written before metrics were expressions.
 */
export type Metric = ExpressionMetric | TypeScriptMetric;

/**
 * A constraint is a condition the model is meant to keep, written in the
 * expression language over the places, parameters and metrics of the root
 * net. It holds at one instant, or reads a whole run through `ALWAYS` and
 * `EVENTUALLY`.
 */
export type ModelConstraint = {
  id: ID;
  name: string;
  title?: string;
  description?: string;
  /** The condition, as text of the expression language. */
  expression: string;
};

/**
 * A library the document takes components from, under the id its publisher
 * gives it. The id is kept as written. What the library holds is resolved
 * when the document is opened: nothing of it is stored here.
 */
export type Import = { id: string };

/**
 * A reference to a component. Without `from` it names a component of the
 * document by its id. With `from` it names a component of the import of that
 * id, by the id the component has in its library, kept as written.
 */
export type ComponentReference = { from?: string; id: ID };

/**
 * The component the document runs for the instances of an interface that
 * choose none themselves.
 */
export type DefaultImplementation = {
  interface: ComponentReference;
  component: ComponentReference;
};

/** An instance of a component placed inside a net. */
export type ComponentInstance = {
  id: ID;
  name: string;
  title?: string;
  description?: string;
  /** Host-defined data, opaque to Petrinaut. */
  metadata?: Record<string, JsonValue>;
  /** The component this instance instantiates: one of the document or of an import. */
  component: ComponentReference;
  /**
   * Concrete values for the component's parameters.
   * Keys are parameter IDs from the referenced component; values are expressions.
   */
  parameterValues: Record<ID, string>;
  /**
   * For an instance of an interface: the component that runs in its place.
   * Absent, the document's default implementation for the interface applies.
   */
  implementation?: ComponentReference;
  // UI positioning
  x: number;
  y: number;
};

export type Component = {
  /** Component id, a lowercase UUID (see `isPetrinautId`). */
  id: ID;
  name: string;
  title?: string;
  description?: string;
  /** Host-defined data, opaque to Petrinaut. */
  metadata?: Record<string, JsonValue>;
  /**
   * The component's icon, as SVG markup. Its shape is drawn in one colour on
   * the cards of the component's instances, in place of the default glyph.
   * The markup is untrusted: draw it as an image, never as page markup.
   */
  iconSvg?: string;
  /** CSS colour of the component's icon and its tile, as a token type has. */
  displayColor?: string;
  /**
   * A signature: ports, types and parameters with no transition or instance.
   * An instance of it runs the implementation bound to it, the instance's
   * own choice or the document's default.
   */
  interface?: true;
  /**
   * The interfaces this component implements. For each, it has a port of the
   * same name and token type and a parameter of each name.
   */
  implements?: ID[];
  places: Place[];
  transitions: Transition[];
  types: Color[];
  /** The enums the attributes of this component's types can share. */
  enums?: EnumDefinition[];
  differentialEquations: DifferentialEquation[];
  parameters: Parameter[];
  componentInstances?: ComponentInstance[];
  /** Fusions among this component's places and its instances' ports. */
  fusions?: Fusion[];
};

export type SDCPN = {
  description?: string;
  /** Host-defined data, opaque to Petrinaut. */
  metadata?: Record<string, JsonValue>;
  places: Place[];
  transitions: Transition[];
  types: Color[];
  /** The enums the attributes of the root net's types can share. */
  enums?: EnumDefinition[];
  differentialEquations: DifferentialEquation[];
  parameters: Parameter[];
  scenarios?: Scenario[];
  metrics?: Metric[];
  /**
   * Conditions the model is meant to keep. Absent in a net that never had
   * one, and an empty list in a net whose last one was removed.
   */
  constraints?: ModelConstraint[];
  /** The libraries the document's instances and bindings take components from. */
  imports?: Import[];
  components?: Component[];
  componentInstances?: ComponentInstance[];
  /** Fusions among the root net's places and its instances' ports. */
  fusions?: Fusion[];
  /**
   * The component that runs for instances of each interface, unless an
   * instance chooses its own: one entry per interface.
   */
  implementations?: DefaultImplementation[];
};

export type MinimalNetMetadata = {
  /** Net id, a lowercase UUID (see `isPetrinautId`). */
  netId: string;
  title: string;
  lastUpdated: string;
};

export type MutateSDCPN = (mutateFn: (sdcpn: SDCPN) => void) => void;
