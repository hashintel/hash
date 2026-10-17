/**
 * @layerRoot core.simulation.authoring.adhoc
 * @role The ad-hoc scenario model: serializable form state, pure edit actions, and synthesis to a generated scenario
 *
 * Ad-hoc scenarios: an inline initial-state + parameters definition compiled
 * into a `Scenario` value at run time. The definition itself may persist on
 * a saved scenario (`initialState.type: "adhoc"`); the synthesized scenario
 * never persists.
 *
 * Three shapes cross this module, in pipeline order:
 *
 * 1. {@link AdHocScenarioState} — the form's editing state: per-place token
 *    spreadsheets whose every cell is an expression, rows that are Fixed (one
 *    token) or Dynamic (a count expression's worth of tokens, `kind:
 *    "template"` here) and mix freely within one place, shared column values,
 *    and named Variables at two scopes.
 * 2. {@link AdHocSynthesisOutput} — what synthesis emits: a code-mode
 *    {@link Scenario} (the one initial-state mode whose expressions, loops and
 *    intermediate names the existing `compileScenario` already evaluates in
 *    its hardened sandbox, so nothing in the compiler changes) plus one
 *    {@link AdHocOptimizedField} per enabled Optimize toggle, carrying the
 *    generated parameter's name, its typed domain, and the form location it
 *    came from.
 * 3. The downstream forms: `output.scenario` feeds `compileScenario` directly
 *    (plain runs), and {@link adHocOptimizationBindings} turns the optimized
 *    fields into the `parameterBindings` record of a
 *    `PetrinautOptimizationManifest` (optimization runs).
 *
 * Generated parameters take deterministic names (see
 * {@link adHocParameterName}): they are the join key from optimization
 * results back to the thing the user selected, so they derive from the source
 * rather than from randomness and must stay stable across synthesis runs.
 *
 * Expression vocabulary, matching the scenario code editor: net parameters
 * are `parameters.<name>`; top-level Variables are `scenario.<name>` (they
 * stand in for scenario parameters in this form); per-place Variables are
 * bare names. `i` and `count` are per row: inside a dynamic row, `i` runs
 * from 0 to that row's count minus one and `count` is that row's count; a
 * fixed row sees its position in the place's row list as `i` and `1` as
 * `count`. A shared column's expression evaluates per row in the same scope,
 * so it may read `i`. A dynamic row's count may read the place's Variables
 * too — it evaluates once, before any row exists, so only Variables whose
 * values don't use `i`/`count` are legal there.
 */

import { toPetrinautId } from "../../../../petrinaut-id";
import { isDangerousRecordKey } from "../../../../validation/record-keys";
import { runSandboxed, SHADOWED_GLOBALS } from "../../sandbox";
import { range } from "../helpers";

// The helpers in scope for the module's own constant evaluation (bounds,
// exposed defaults, place totals). The synthesized scenario itself runs
// through the HIR interpreter, which binds `range` natively.
const SCENARIO_HELPERS: Record<string, unknown> = { range };

import type {
  PetrinautOptimizationManifest,
  PetrinautOptimizationDomain,
} from "../../../../optimization";
import type {
  AdHocColouredPlace,
  AdHocOptimizeSettings,
  AdHocPlaceState,
  AdHocRow,
  AdHocScenarioState,
  AdHocValue,
  AdHocVariable,
  Color,
  ColorElementType,
  Parameter,
  Place,
  Scenario,
  ScenarioParameter,
} from "../../../../types/sdcpn";

// -- Form state ---------------------------------------------------------------
//
// The state shapes live in `types/sdcpn` — a persisted scenario may carry an
// ad-hoc definition, which makes them document types. They are re-exported
// here so the ad-hoc modules stay the one import surface for the feature.

export type {
  AdHocColouredPlace,
  AdHocNetParameter,
  AdHocOptimizeSettings,
  AdHocPlaceState,
  AdHocRow,
  AdHocScenarioState,
  AdHocUncolouredPlace,
  AdHocValue,
  AdHocVariable,
} from "../../../../types/sdcpn";

/** Everything from the net that synthesis resolves names and types against. */
export interface AdHocSynthesisContext {
  netParameters: Parameter[];
  places: Place[];
  types: Color[];
}

// -- Value targets and slots -----------------------------------------------------
//
// A target names one value-carrying location in the form state; a slot names
// one editable text within it (the expression, or one optimize bound). Slots
// are the join key between synthesis errors, LSP diagnostics, and the form's
// rendering of both, so their string form must be stable and path-safe.

export type AdHocValueTarget =
  | {
      kind: "variable";
      /** `null` for a top-level Variable, the owning place otherwise. */
      placeId: string | null;
      /** Position in the owning `variables` list. */
      index: number;
    }
  | { kind: "netParameter"; parameterId: string }
  | { kind: "cell"; placeId: string; row: number; column: number }
  | { kind: "column"; placeId: string; column: number }
  | {
      kind: "count";
      placeId: string;
      /** `null` for an uncoloured place's count, the row index otherwise. */
      row: number | null;
    };

export type AdHocValuePart = "expression" | "min" | "max" | "step" | "name";

export interface AdHocSlot {
  target: AdHocValueTarget;
  part: AdHocValuePart;
}

/**
 * Escapes an id to letters, digits, and `-<hex>-` escapes. Slot keys become
 * file-path and URI segments, and Monaco normalizes percent-escapes when it
 * round-trips a URI, so the escape alphabet must survive `URI.parse` +
 * `toString` unchanged and must not contain the `_` separator.
 */
const encodeSlotSegment = (value: string): string =>
  value.replace(
    /[^A-Za-z0-9]/gu,
    (character) => `-${character.codePointAt(0)!.toString(16)}-`,
  );

/**
 * The stable string form of a slot, safe as a single URI or file path
 * segment. The form computes the same key when rendering a slot, so LSP
 * diagnostics and synthesis errors join back to the right editor.
 */
export function adHocSlotKey(slot: AdHocSlot): string {
  const { target, part } = slot;
  let base: string;
  switch (target.kind) {
    case "variable":
      base =
        target.placeId === null
          ? `var_net_${target.index}`
          : `var_pl_${encodeSlotSegment(target.placeId)}_${target.index}`;
      break;
    case "netParameter":
      base = `param_${encodeSlotSegment(target.parameterId)}`;
      break;
    case "cell":
      base = `cell_${encodeSlotSegment(target.placeId)}_${target.row}_${target.column}`;
      break;
    case "column":
      base = `col_${encodeSlotSegment(target.placeId)}_${target.column}`;
      break;
    case "count":
      base =
        target.row === null
          ? `count_${encodeSlotSegment(target.placeId)}`
          : `count_${encodeSlotSegment(target.placeId)}_${target.row}`;
      break;
  }
  return `${base}.${part}`;
}

/**
 * Labels the targets of one form state, in the prototype's attribution
 * notation: `Space › item 0 › x`, `Space › direction`, `Space › angle`,
 * `rate`. The place, colour, and parameter lookups are indexed once: a form
 * labels every value slot on every render, and searching the context per
 * label made that quadratic in the net's size.
 */
export function createAdHocTargetLabeler(
  state: AdHocScenarioState,
  context: AdHocSynthesisContext,
): (target: AdHocValueTarget) => string {
  const placeById = new Map(context.places.map((place) => [place.id, place]));
  const typeById = new Map(context.types.map((type) => [type.id, type]));
  const parameterById = new Map(
    context.netParameters.map((parameter) => [parameter.id, parameter]),
  );
  const placeName = (placeId: string): string =>
    placeById.get(placeId)?.name ?? placeId;
  const elementName = (placeId: string, column: number): string => {
    const place = placeById.get(placeId);
    const colour = place?.colorId ? typeById.get(place.colorId) : undefined;
    return colour?.elements[column]?.name ?? `column ${column}`;
  };

  return (target) => {
    switch (target.kind) {
      case "variable": {
        if (target.placeId === null) {
          return (
            state.variables[target.index]?.name ?? `variable ${target.index}`
          );
        }
        const placeState = state.places[target.placeId];
        const name =
          placeState?.kind === "coloured"
            ? (placeState.variables[target.index]?.name ??
              `variable ${target.index}`)
            : `variable ${target.index}`;
        return `${placeName(target.placeId)} › ${name}`;
      }
      case "netParameter":
        return (
          parameterById.get(target.parameterId)?.name ?? target.parameterId
        );
      case "cell":
        return `${placeName(target.placeId)} › item ${target.row} › ${elementName(target.placeId, target.column)}`;
      case "column":
        return `${placeName(target.placeId)} › ${elementName(target.placeId, target.column)}`;
      case "count":
        return target.row === null
          ? `${placeName(target.placeId)} › count`
          : `${placeName(target.placeId)} › item ${target.row} › count`;
    }
  };
}

/**
 * The user-facing path of one target; see {@link createAdHocTargetLabeler}
 * for labelling many targets of the same state.
 */
export function adHocTargetLabel(
  target: AdHocValueTarget,
  state: AdHocScenarioState,
  context: AdHocSynthesisContext,
): string {
  return createAdHocTargetLabeler(state, context)(target);
}

// -- Synthesis outcomes -----------------------------------------------------------

export interface AdHocSynthesisError {
  source: "variable" | "cell" | "count" | "netParameter" | "bounds";
  /** The generated parameter name, variable name, or place id that failed. */
  itemId: string;
  /** The slot the error belongs to, for rendering it at the right editor. */
  slot: AdHocSlot;
  message: string;
}

/** One enabled Optimize toggle, resolved to a generated scenario parameter. */
export interface AdHocOptimizedField {
  /** The generated parameter's deterministic `adhoc_*` name. */
  parameterName: string;
  /** The user-facing path of the source, e.g. `Space › item 0 › x`. */
  label: string;
  target: AdHocValueTarget;
  domain: PetrinautOptimizationDomain;
  /** The generated parameter's preview default. */
  default: number;
}

/**
 * What synthesis emits: the generated scenario (never persisted) and one
 * entry per enabled Optimize toggle. `scenario` feeds `compileScenario`
 * directly; {@link adHocOptimizationBindings} turns `optimizedFields` into a
 * manifest's `parameterBindings`.
 */
export interface AdHocSynthesisOutput {
  scenario: Scenario;
  optimizedFields: AdHocOptimizedField[];
}

export type SynthesizeAdHocScenarioOutcome =
  | { ok: true; scenario: Scenario }
  | { ok: false; errors: AdHocSynthesisError[] };

export type SynthesizeAdHocOptimizationOutcome =
  | { ok: true; output: AdHocSynthesisOutput }
  | { ok: false; errors: AdHocSynthesisError[] };

/**
 * The transform from synthesis output to an optimization manifest's
 * `parameterBindings`. Every generated parameter is optimized by
 * construction, so every binding is an optimize binding.
 */
export function adHocOptimizationBindings(
  optimizedFields: readonly AdHocOptimizedField[],
): PetrinautOptimizationManifest["scenario"]["parameterBindings"] {
  const bindings: PetrinautOptimizationManifest["scenario"]["parameterBindings"] =
    {};
  for (const field of optimizedFields) {
    bindings[field.parameterName] = { kind: "optimize", domain: field.domain };
  }
  return bindings;
}

// -- Deterministic parameter names ---------------------------------------------

/**
 * Names generated parameters after their source, so an optimization result
 * row reads as the thing the user selected. Two places may share a name, so
 * repeated names take an ordinal suffix (`~2`, `~3`, …) in `places` order.
 */
export function adHocPlaceKey(places: Place[], placeId: string): string {
  const place = places.find((candidate) => candidate.id === placeId);
  if (!place) {
    return placeId;
  }
  const sameName = places.filter((candidate) => candidate.name === place.name);
  const ordinal = sameName.findIndex((candidate) => candidate.id === placeId);
  return ordinal > 0 ? `${place.name}~${ordinal + 1}` : place.name;
}

const identifierSegment = (value: string): string =>
  value.replace(/[^A-Za-z0-9]+/gu, "_");

export const adHocParameterName = {
  cell: (placeKey: string, row: number, field: string): string =>
    `adhoc_${identifierSegment(placeKey)}_r${row}_${identifierSegment(field)}`,
  /** A shared column: `col` stands where a row ordinal would. */
  column: (placeKey: string, field: string): string =>
    `adhoc_${identifierSegment(placeKey)}_col_${identifierSegment(field)}`,
  variable: (scope: string, name: string): string =>
    `adhoc_var_${identifierSegment(scope)}_${identifierSegment(name)}`,
  /**
   * A count: the whole place's for an uncoloured place, one dynamic row's
   * otherwise. Kept under its own prefix so a colour element named `count`
   * cannot collide with it.
   */
  count: (placeKey: string, row?: number): string =>
    row === undefined
      ? `adhoc_count_${identifierSegment(placeKey)}`
      : `adhoc_count_${identifierSegment(placeKey)}_r${row}`,
  netParameter: (variableName: string): string =>
    `adhoc_param_${identifierSegment(variableName)}`,
} as const;

/** The scope segment for top-level Variables in generated parameter names. */
export const AD_HOC_TOP_LEVEL_SCOPE = "net";

// -- Validation helpers ---------------------------------------------------------

const IDENTIFIER_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$]*$/u;

// Words that are reserved in the generated code's scope: the evaluator's own
// arguments, the scenario helpers, the spreadsheet vocabulary (`i`, `count`),
// and JavaScript keywords a `const` declaration would reject.
const RESERVED_NAMES = new Set([
  "parameters",
  "scenario",
  "i",
  "count",
  ...Object.keys(SCENARIO_HELPERS),
  ..."break case catch class const continue debugger default delete do else enum export extends false finally for function if import in instanceof new null return super switch this throw true try typeof var void while with yield let static await".split(
    " ",
  ),
]);

function validateVariableName(name: string): string | null {
  if (!IDENTIFIER_PATTERN.test(name)) {
    return `"${name}" is not a valid variable name (letters, digits, _ and $, not starting with a digit).`;
  }
  if (RESERVED_NAMES.has(name)) {
    return `"${name}" is reserved and cannot name a variable.`;
  }
  if (isDangerousRecordKey(name)) {
    return `"${name}" is a reserved JavaScript property name and cannot name a variable.`;
  }
  if (name.startsWith("__adhoc")) {
    return `"${name}" collides with generated code; names may not start with "__adhoc".`;
  }
  return null;
}

/** Whether a name can be declared in generated code and ambient LSP scope. */
export function isValidAdHocVariableName(name: string): boolean {
  return validateVariableName(name) === null;
}

/**
 * Conservatively extracts candidate references from an expression: bare
 * identifiers (per-place Variables), `scenario.<name>` members (top-level
 * Variables) and `parameters.<name>` members (net parameters). Purely
 * lexical: it over-approximates (an identifier inside a string literal
 * counts), which errs toward reporting a dependency rather than missing one.
 */
function referencedNames(expression: string): Set<string> {
  const names = new Set<string>();
  for (const match of expression.matchAll(
    /(?<![.\w$])[A-Za-z_$][A-Za-z0-9_$]*/gu,
  )) {
    names.add(match[0]);
  }
  for (const match of expression.matchAll(
    /(?<![.\w$])parameters\s*\.\s*([A-Za-z_$][A-Za-z0-9_$]*)/gu,
  )) {
    names.add(`parameters.${match[1]}`);
  }
  for (const match of expression.matchAll(
    /(?<![.\w$])scenario\s*\.\s*([A-Za-z_$][A-Za-z0-9_$]*)/gu,
  )) {
    names.add(`scenario.${match[1]}`);
  }
  return names;
}

// -- Sandbox evaluation for bounds, defaults and totals ---------------------------

const HELPER_NAMES = Object.keys(SCENARIO_HELPERS);
const HELPER_VALUES = Object.values(SCENARIO_HELPERS);

function freeze<T extends Record<string, unknown>>(record: T): T {
  return Object.freeze(Object.assign(Object.create(null), record)) as T;
}

/**
 * Evaluates one expression as raw JavaScript in the hardened new-Function
 * shape the place visualizer shares (`SHADOWED_GLOBALS` + `runSandboxed`) —
 * used here because synthesis runs synchronously, where HIR lowering (which
 * needs the TypeScript compiler, worker-only in the browser) is unavailable.
 * The non-optimized top-level Variables are in scope as `scenario.<name>`,
 * built in declaration order so later Variables may read earlier ones. Used
 * for bound expressions (which must resolve to constants at synthesis time),
 * for generated parameters' preview defaults, and for place totals.
 */
function evaluateConstant(
  expression: string,
  parameters: Record<string, number | boolean>,
  variables: readonly { name: string; expression: string }[],
): unknown {
  const assignments = variables
    .map(
      ({ name, expression: value }) =>
        `__adhocVars[${JSON.stringify(name)}] = (${value});`,
    )
    .join("\n");
  const body = [
    `"use strict"; var ${SHADOWED_GLOBALS};`,
    `const __adhocVars = {};`,
    `{`,
    `  const scenario = __adhocVars;`,
    assignments,
    `}`,
    `return (function (scenario) { return (${expression}); })(__adhocVars);`,
  ].join("\n");
  // eslint-disable-next-line no-new-func,typescript-eslint/no-implied-eval -- intentional: user-authored expressions in the shared hardened sandbox (see sandbox.ts)
  const fn = new Function("parameters", "scenario", ...HELPER_NAMES, body) as (
    ...args: unknown[]
  ) => unknown;
  return runSandboxed(() =>
    fn(freeze(parameters), freeze({}), ...HELPER_VALUES),
  );
}

function netParameterDefaults(
  context: AdHocSynthesisContext,
): Record<string, number | boolean> {
  const defaults: Record<string, number | boolean> = {};
  for (const parameter of context.netParameters) {
    defaults[parameter.variableName] =
      parameter.type === "boolean"
        ? parameter.defaultValue === "true" || parameter.defaultValue === "1"
        : Number(parameter.defaultValue);
  }
  return defaults;
}

function constantVariables(
  state: AdHocScenarioState,
): { name: string; expression: string }[] {
  return state.variables
    .filter((variable) => !variable.optimize)
    .map((variable) => ({
      name: variable.name,
      expression: variable.expression,
    }));
}

// -- State transitions ------------------------------------------------------------
//
// The restore rules are model semantics, not component behaviour: toggling
// Optimize must not overwrite the expression, toggling it back restores the
// previous bounds, cycling a row's kind restores its previous count, and
// re-sharing a column restores the most recent shared value. They live here
// so every consumer of the form state gets them.

/** Default bounds a first-time Optimize toggle opens with. */
export const AD_HOC_DEFAULT_OPTIMIZE: AdHocOptimizeSettings = {
  min: "0",
  max: "1",
  scale: "linear",
};

/** Default bounds a count's first-time Optimize opens with. */
export const AD_HOC_DEFAULT_COUNT_OPTIMIZE: AdHocOptimizeSettings = {
  min: "0",
  max: "10",
  scale: "linear",
};

/**
 * Turns a value's Optimize toggle on or off. The expression is never
 * touched; turning on restores the retained settings (or the defaults on
 * first use), turning off retains the settings for the next time.
 */
export function toggleAdHocOptimize(
  value: AdHocValue,
  on: boolean,
  defaults: AdHocOptimizeSettings = AD_HOC_DEFAULT_OPTIMIZE,
): AdHocValue {
  if (on) {
    return {
      ...value,
      optimize: value.optimize ?? value.retainedOptimize ?? defaults,
    };
  }
  if (!value.optimize) {
    return value;
  }
  return { ...value, optimize: null, retainedOptimize: value.optimize };
}

/**
 * Advances a row's kind one step along the gutter cycle: Fixed → Dynamic →
 * count-Optimized → Fixed. Consumers without Optimize pass `includeOptimize:
 * false` and the cycle skips the optimized stage. Nothing is thrown away:
 * leaving Dynamic retains the count (bounds included) on the fixed row, and
 * returning restores it.
 */
export function cycleAdHocRowKind(
  row: AdHocRow,
  includeOptimize = true,
): AdHocRow {
  if (row.kind === "fixed") {
    const retained = row.retainedCount;
    const count: AdHocValue = retained
      ? { ...toggleAdHocOptimize(retained, false) }
      : { expression: "1", optimize: null };
    const { retainedCount: _restored, ...rest } = row;
    return { ...rest, kind: "template", count };
  }
  if (includeOptimize && !row.count.optimize) {
    return {
      ...row,
      count: toggleAdHocOptimize(
        row.count,
        true,
        AD_HOC_DEFAULT_COUNT_OPTIMIZE,
      ),
    };
  }
  return {
    kind: "fixed",
    cells: row.cells,
    retainedCount: toggleAdHocOptimize(row.count, false),
  };
}

/** The user-facing kind of a row: what the gutter menu selects. */
export type AdHocRowKind = "fixed" | "dynamic" | "optimized";

/** The user-facing kind of a row (an optimized row is a dynamic row whose count is optimized). */
export function adHocRowKindOf(row: AdHocRow): AdHocRowKind {
  if (row.kind === "fixed") {
    return "fixed";
  }
  return row.count.optimize ? "optimized" : "dynamic";
}

/**
 * Sets a row's kind directly (the gutter menu's selection). The same
 * retention rules as {@link cycleAdHocRowKind}: leaving Dynamic retains the
 * count (bounds included) on the fixed row, and returning restores it.
 */
export function setAdHocRowKind(row: AdHocRow, kind: AdHocRowKind): AdHocRow {
  if (adHocRowKindOf(row) === kind) {
    return row;
  }
  if (kind === "fixed") {
    if (row.kind === "fixed") {
      return row;
    }
    return {
      kind: "fixed",
      cells: row.cells,
      retainedCount: toggleAdHocOptimize(row.count, false),
    };
  }
  const asDynamic: Extract<AdHocRow, { kind: "template" }> =
    row.kind === "template"
      ? row
      : {
          kind: "template",
          cells: row.cells,
          count: row.retainedCount
            ? { ...toggleAdHocOptimize(row.retainedCount, false) }
            : { expression: "1", optimize: null },
        };
  return {
    ...asDynamic,
    count: toggleAdHocOptimize(
      asDynamic.count,
      kind === "optimized",
      AD_HOC_DEFAULT_COUNT_OPTIMIZE,
    ),
  };
}

/**
 * How a coloured place lists its tokens: "static" is one fixed row per
 * token; "dynamic" is a single row whose cells are formulas of `i`, repeated
 * `count` times. A place with any dynamic row reads as dynamic.
 */
export type AdHocTokenMode = "static" | "dynamic";

export function adHocTokenModeOf(rows: readonly AdHocRow[]): AdHocTokenMode {
  return rows.some((row) => row.kind === "template") ? "dynamic" : "static";
}

/**
 * Switches a place's rows between the two token modes. To dynamic: the
 * first dynamic row, or the first fixed row turned dynamic (its count is
 * the number of rows it replaces, or a retained count), or a fresh row with
 * the given default cells, becomes the only row. To static: every dynamic
 * row becomes a fixed one, its count retained for the way back.
 */
export function setAdHocTokenMode(
  rows: readonly AdHocRow[],
  mode: AdHocTokenMode,
  defaultCells: AdHocValue[],
): AdHocRow[] {
  if (adHocTokenModeOf(rows) === mode) {
    return [...rows];
  }
  if (mode === "static") {
    return rows.map((row) => setAdHocRowKind(row, "fixed"));
  }
  const first = rows[0];
  if (!first) {
    return [
      {
        kind: "template",
        count: { expression: "1", optimize: null },
        cells: defaultCells,
      },
    ];
  }
  const dynamic = setAdHocRowKind(first, "dynamic");
  if (dynamic.kind !== "template") {
    return [...rows];
  }
  const count: AdHocValue =
    first.kind === "fixed" && !first.retainedCount && rows.length > 1
      ? { expression: String(rows.length), optimize: null }
      : dynamic.count;
  return [{ ...dynamic, count }];
}

/**
 * Shares a column: one expression supersedes every cell of `field`. The
 * initial shared value is the most recently un-shared one, then the first
 * row's cell (a best guess at intent), then an empty expression. Cells are
 * not modified, so un-sharing restores them exactly.
 */
export function shareAdHocColumn(
  place: AdHocColouredPlace,
  field: string,
  columnIndex: number,
): AdHocColouredPlace {
  if (place.sharedColumns[field]) {
    return place;
  }
  const firstRowCell = place.rows[0]?.cells[columnIndex];
  const shared: AdHocValue =
    place.retainedSharedColumns?.[field] ??
    (firstRowCell ? { ...firstRowCell } : { expression: "", optimize: null });
  return {
    ...place,
    sharedColumns: { ...place.sharedColumns, [field]: shared },
  };
}

/**
 * Un-shares a column, retaining its shared value for a later re-share. The
 * cells reappear exactly as they were, including any Optimize toggles that
 * were held but not honored while the column was shared.
 */
export function unshareAdHocColumn(
  place: AdHocColouredPlace,
  field: string,
): AdHocColouredPlace {
  const shared = place.sharedColumns[field];
  if (!shared) {
    return place;
  }
  const { [field]: _released, ...sharedColumns } = place.sharedColumns;
  return {
    ...place,
    sharedColumns,
    retainedSharedColumns: {
      ...place.retainedSharedColumns,
      [field]: shared,
    },
  };
}

// -- Place totals -----------------------------------------------------------------

export type AdHocPlaceTotal =
  | { resolved: true; total: number }
  | { resolved: false; text: string };

const escapeForPattern = (name: string): string =>
  name.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

/** A bare reference to a per-place Variable (`weight`, not `scenario.weight`). */
const bareReferencePattern = (name: string): RegExp =>
  new RegExp(
    String.raw`(?<![.\w$])${escapeForPattern(name)}(?![A-Za-z0-9_$])`,
    "g",
  );

/**
 * How a per-place Variable's value is produced when read OUTSIDE a row's
 * scope. A dynamic row's count evaluates once, before any token exists, so
 * a Variable it reads must not vary per token.
 */
interface PlaceVariableProduction {
  name: string;
  /** The generated parameter an optimized Variable reads (optimization synthesis). */
  parameterName: string | null;
  /**
   * Expression with earlier plain siblings fully inlined; references to
   * optimized siblings stay bare for the consumer pass to resolve.
   */
  inlinedExpression: string;
  /** Whether the value (transitively) reads `i` or `count`. */
  rowDependent: boolean;
}

function placeVariableProductions(
  placeState: AdHocColouredPlace,
  placeKey: string,
  includeOptimize: boolean,
): PlaceVariableProduction[] {
  const productions: PlaceVariableProduction[] = [];
  for (const variable of placeState.variables) {
    const parameterName =
      includeOptimize && variable.optimize
        ? adHocParameterName.variable(placeKey, variable.name)
        : null;
    let inlinedExpression = variable.expression;
    let rowDependent = false;
    if (parameterName === null) {
      const references = referencedNames(variable.expression);
      rowDependent = references.has("i") || references.has("count");
      for (const earlier of productions) {
        if (earlier.parameterName !== null || !references.has(earlier.name)) {
          continue;
        }
        rowDependent ||= earlier.rowDependent;
        inlinedExpression = inlinedExpression.replace(
          bareReferencePattern(earlier.name),
          () => `(${earlier.inlinedExpression})`,
        );
      }
    }
    productions.push({
      name: variable.name,
      parameterName,
      inlinedExpression,
      rowDependent,
    });
  }
  return productions;
}

/**
 * Inlines a place's Variables into an expression evaluated outside the row
 * scope (a dynamic row's count): plain Variables become their expanded
 * expressions, optimized ones read their generated parameter through
 * `parameterReference`.
 */
function inlinePlaceVariables(
  expression: string,
  productions: readonly PlaceVariableProduction[],
  parameterReference: (parameterName: string) => string,
): string {
  let out = expression;
  // Reverse declaration order: substituting a later Variable may surface
  // bare references to earlier OPTIMIZED siblings (plain ones are already
  // expanded), which the later passes then resolve.
  for (const production of [...productions].reverse()) {
    out = out.replace(bareReferencePattern(production.name), () =>
      production.parameterName !== null
        ? parameterReference(production.parameterName)
        : `(${production.inlinedExpression})`,
    );
  }
  return out;
}

/**
 * The neutral expression an empty slot synthesizes as, per element type: an
 * empty cell means "the zero value", never a compile error. UUIDs get the
 * nil UUID — `Uuid.generate()` is kernel-only, and nil is the engine's uuid
 * default too.
 */
export const adHocNeutralExpression = (
  type: ColorElementType | "ratio",
): string => {
  switch (type) {
    case "boolean":
      return "false";
    case "string":
      return '""';
    case "uuid":
      return '"00000000-0000-0000-0000-000000000000"';
    default:
      return "0";
  }
};

/**
 * Replaces every empty expression with its slot's neutral, so an empty slot
 * synthesizes as "nothing here" instead of erroring: cells and shared
 * columns by element type, Variables by their type, a dynamic row's count
 * as 1, an uncoloured place's count as 0. Two kinds of emptiness keep their
 * meaning: a net-parameter override (empty keeps the default) and the kept
 * expression of an honored Optimize slot (the preview default falls back to
 * the domain midpoint).
 */
function withNeutralAdHocExpressions(
  state: AdHocScenarioState,
  context: AdHocSynthesisContext,
  includeOptimize: boolean,
): AdHocScenarioState {
  const substitute = <Value extends AdHocValue>(
    value: Value,
    neutral: string,
  ): Value =>
    value.expression.trim() === "" && !(includeOptimize && value.optimize)
      ? { ...value, expression: neutral }
      : value;
  const substituteVariables = (list: AdHocVariable[]): AdHocVariable[] =>
    list.map((variable) =>
      substitute(variable, adHocNeutralExpression(variable.type)),
    );

  return {
    ...state,
    variables: substituteVariables(state.variables),
    places: Object.fromEntries(
      Object.entries(state.places).map(
        ([placeId, placeState]): [string, AdHocPlaceState] => {
          if (placeState.kind === "uncoloured") {
            return [
              placeId,
              { ...placeState, count: substitute(placeState.count, "0") },
            ];
          }
          const place = context.places.find(
            (candidate) => candidate.id === placeId,
          );
          const colour = place?.colorId
            ? context.types.find((type) => type.id === place.colorId)
            : undefined;
          const elements = colour?.elements ?? [];
          const cellNeutral = (column: number): string =>
            adHocNeutralExpression(elements[column]?.type ?? "real");
          const columnNeutral = (field: string): string =>
            adHocNeutralExpression(
              elements.find((element) => element.name === field)?.type ??
                "real",
            );
          return [
            placeId,
            {
              ...placeState,
              variables: substituteVariables(placeState.variables),
              sharedColumns: Object.fromEntries(
                Object.entries(placeState.sharedColumns).map(
                  ([field, value]) => [
                    field,
                    substitute(value, columnNeutral(field)),
                  ],
                ),
              ),
              rows: placeState.rows.map((row) =>
                row.kind === "template"
                  ? {
                      ...row,
                      count: substitute(row.count, "1"),
                      cells: row.cells.map((cell, column) =>
                        substitute(cell, cellNeutral(column)),
                      ),
                    }
                  : {
                      ...row,
                      cells: row.cells.map((cell, column) =>
                        substitute(cell, cellNeutral(column)),
                      ),
                    },
              ),
            },
          ];
        },
      ),
    ),
  };
}

/**
 * A plain number literal, optionally signed; whitespace around it allowed.
 * The integer part is `0` or starts with a non-zero digit: `00` and `07` are
 * not strict-mode literals, and the expression language rejects them.
 */
const NUMERIC_LITERAL_PATTERN = /^\s*-?(?:(?:0|[1-9]\d*)(?:\.\d*)?|\.\d+)\s*$/;

/**
 * The shared set-up of every count-level evaluation over one form state:
 * the neutral-filled normalization, parameter defaults, constant Variables,
 * the optimized names a count may not resolve through, and the count
 * resolver itself.
 */
function adHocCountEnvironment(
  state: AdHocScenarioState,
  context: AdHocSynthesisContext,
) {
  // Empty expressions read as their neutral here too, so an emptied count
  // never leaks "" into the printed total.
  const normalized = withNeutralAdHocExpressions(state, context, true);
  const parameters = netParameterDefaults(context);
  const constants = constantVariables(normalized);

  const optimizedNames = new Set<string>();
  for (const variable of normalized.variables) {
    if (variable.optimize) {
      optimizedNames.add(`scenario.${variable.name}`);
    }
  }
  if (normalized.netParameters.some((entry) => entry.optimize)) {
    const parameterById = new Map(
      context.netParameters.map((parameter) => [parameter.id, parameter]),
    );
    for (const entry of normalized.netParameters) {
      const parameter = entry.optimize
        ? parameterById.get(entry.parameterId)
        : undefined;
      if (parameter) {
        optimizedNames.add(`parameters.${parameter.variableName}`);
      }
    }
  }

  const resolveCount = (
    count: AdHocValue,
    inline: (expression: string) => string = (expression) => expression,
  ): number | string => {
    if (count.optimize) {
      return `${count.optimize.min} … ${count.optimize.max}`;
    }
    if (NUMERIC_LITERAL_PATTERN.test(count.expression)) {
      const literal = Number(count.expression);
      // A digit string past Number's range is Infinity: no total to report,
      // so it falls through to the evaluator, which leaves it unresolved.
      if (Number.isFinite(literal)) {
        return Math.max(0, Math.round(literal));
      }
    }
    for (const name of referencedNames(count.expression)) {
      if (optimizedNames.has(name)) {
        return count.expression;
      }
    }
    try {
      const value = evaluateConstant(
        inline(count.expression),
        parameters,
        constants,
      );
      if (typeof value === "number" && Number.isFinite(value)) {
        return Math.max(0, Math.round(value));
      }
    } catch {
      // Falls through to printing the expression.
    }
    return count.expression;
  };

  const inlineCountFor = (
    placeState: AdHocColouredPlace,
    placeId: string,
  ): ((expression: string) => string) => {
    const placeProductions = placeVariableProductions(
      placeState,
      adHocPlaceKey(context.places, placeId),
      true,
    );
    return (expression: string): string =>
      inlinePlaceVariables(
        expression,
        placeProductions,
        (parameterName) => `(scenario[${JSON.stringify(parameterName)}])`,
      );
  };

  return { normalized, parameters, constants, resolveCount, inlineCountFor };
}

/**
 * Resolves the token totals of one form state's places: the sum of every
 * row's count (1 per fixed row). A total resolves to a number unless a
 * count is optimized or depends on something that is; then the unresolved
 * parts are printed as they are, joined onto whatever did resolve.
 *
 * The normalization, parameter defaults, constant Variables, and optimized
 * names are computed once and shared by every place asked for: a form asks
 * for every place's total on every render, and recomputing them per place
 * made that quadratic in the number of places. A count that is a plain
 * number literal resolves without the sandbox — building a function per
 * literal cost more than everything else in a large form.
 */
export function createAdHocPlaceTotalResolver(
  state: AdHocScenarioState,
  context: AdHocSynthesisContext,
): (placeId: string) => AdHocPlaceTotal {
  const { normalized, resolveCount, inlineCountFor } = adHocCountEnvironment(
    state,
    context,
  );

  return (placeId) => {
    const placeState = normalized.places[placeId];
    if (!placeState) {
      return { resolved: true, total: 0 };
    }
    if (placeState.kind === "uncoloured") {
      const term = resolveCount(placeState.count);
      if (typeof term === "number") {
        return { resolved: true, total: term };
      }
      return { resolved: false, text: term };
    }

    let resolvedSum = 0;
    const unresolved: string[] = [];

    // Counts may read the place's Variables; expand them so a count over
    // constant Variables still totals. An optimized or `i`-dependent
    // Variable makes the expansion non-constant, which falls through to
    // printing the count as written. Productions are built only for places
    // with a dynamic row — fixed rows never read them.
    let inlineCount: ((expression: string) => string) | undefined;
    for (const row of placeState.rows) {
      if (row.kind === "fixed") {
        resolvedSum += 1;
        continue;
      }
      inlineCount ??= inlineCountFor(placeState, placeId);
      const term = resolveCount(row.count, inlineCount);
      if (typeof term === "number") {
        resolvedSum += term;
      } else {
        unresolved.push(term);
      }
    }

    if (unresolved.length === 0) {
      return { resolved: true, total: resolvedSum };
    }
    const parts = resolvedSum > 0 ? [String(resolvedSum)] : [];
    return { resolved: false, text: [...parts, ...unresolved].join(" + ") };
  };
}

// -- Per-token preview --------------------------------------------------------------

/** One cell of the per-token preview: the value a token gets, or why not. */
export type AdHocTokenPreviewCell =
  | { kind: "value"; text: string }
  | { kind: "interval"; text: string }
  | { kind: "error"; text: string };

/** One token of the per-token preview, with the row it expands from. */
export interface AdHocTokenPreviewRow {
  /** The `i` the row's expressions see for this token (0-based, as synthesis binds it). */
  i: number;
  /** The index of the form row this token expands from. */
  rowIndex: number;
  cells: AdHocTokenPreviewCell[];
}

/**
 * The per-token view of a coloured place: one row per token, each cell
 * printing the value its expression evaluates to with `i` and `count`
 * bound as synthesis binds them. Unavailable when a row's count has no
 * value yet (optimized, or reading something unresolved).
 */
export type AdHocTokenPreview =
  | { available: true; total: number; tokens: AdHocTokenPreviewRow[] }
  | { available: false; reason: string };

const PREVIEW_DIGITS = 4;

function formatPreviewValue(value: unknown): string {
  if (typeof value === "number") {
    if (!Number.isFinite(value)) {
      return String(value);
    }
    const rounded = Number(value.toFixed(PREVIEW_DIGITS));
    return String(rounded);
  }
  if (typeof value === "string") {
    return value;
  }
  if (typeof value === "boolean" || value === null || value === undefined) {
    return String(value);
  }
  try {
    return JSON.stringify(value);
  } catch {
    return Object.prototype.toString.call(value);
  }
}

/**
 * Builds the per-token preview of every coloured place in one form state;
 * see {@link AdHocTokenPreview}. Each row's cells are evaluated in one
 * sandboxed function per row, called once per token, so a place with many
 * tokens costs one compilation per row rather than one per cell. `limit`
 * caps the tokens evaluated for a row (the form shows a window, not every
 * token of a large place); the total still reports every token.
 */
export function createAdHocTokenPreviewer(
  state: AdHocScenarioState,
  context: AdHocSynthesisContext,
  limit = 100,
): (placeId: string) => AdHocTokenPreview {
  const { normalized, parameters, constants, resolveCount, inlineCountFor } =
    adHocCountEnvironment(state, context);
  const typeById = new Map(context.types.map((type) => [type.id, type]));
  const placeById = new Map(context.places.map((place) => [place.id, place]));

  return (placeId) => {
    const placeState = normalized.places[placeId];
    const place = placeById.get(placeId);
    if (!placeState || placeState.kind !== "coloured" || !place) {
      return { available: false, reason: "Not a coloured place." };
    }
    const elements = place.colorId
      ? (typeById.get(place.colorId)?.elements ?? [])
      : [];

    // Every row's count first: one unresolved count and there is no table
    // to draw, whatever the other rows say.
    const counts: number[] = [];
    let inlineCount: ((expression: string) => string) | undefined;
    for (const row of placeState.rows) {
      if (row.kind === "fixed") {
        counts.push(1);
        continue;
      }
      if (row.count.optimize) {
        return {
          available: false,
          reason:
            "A count is optimized, so the number of tokens is not known yet.",
        };
      }
      inlineCount ??= inlineCountFor(placeState, placeId);
      const term = resolveCount(row.count, inlineCount);
      if (typeof term !== "number") {
        return {
          available: false,
          reason: `The count "${term}" has no value yet.`,
        };
      }
      counts.push(term);
    }

    const total = counts.reduce((sum, count) => sum + count, 0);
    const tokens: AdHocTokenPreviewRow[] = [];

    const topLevelAssignments = constants
      .map(
        ({ name, expression }) =>
          `__adhocVars[${JSON.stringify(name)}] = (${expression});`,
      )
      .join("\n");
    const variableDeclarations = placeState.variables.map((variable) =>
      variable.optimize
        ? `const ${variable.name} = undefined;`
        : `const ${variable.name} = (${variable.expression});`,
    );

    placeState.rows.forEach((row, rowIndex) => {
      const count = counts[rowIndex] ?? 0;
      if (count === 0 || tokens.length >= limit) {
        return;
      }
      const width = Math.max(row.cells.length, elements.length);
      const cellSources = Array.from({ length: width }, (_, columnIndex) => {
        const element = elements[columnIndex];
        const name = element ? element.name : `__column${columnIndex}`;
        const shared = placeState.sharedColumns[name];
        const value = shared ?? row.cells[columnIndex];
        if (!value) {
          return {
            interval: null,
            source: adHocNeutralExpression(element ? element.type : "real"),
          };
        }
        if (value.optimize) {
          return {
            interval: `${value.optimize.min} … ${value.optimize.max}`,
            source: "undefined",
          };
        }
        return { interval: null, source: value.expression };
      });
      const cellProbes = cellSources.map(
        ({ source: cellSource }) =>
          `(() => { try { return [true, (${cellSource})]; } catch (error) { return [false, String(error && error.message || error)]; } })()`,
      );
      const body = [
        `"use strict"; var ${SHADOWED_GLOBALS};`,
        `const __adhocVars = {};`,
        `{`,
        `  const scenario = __adhocVars;`,
        topLevelAssignments,
        `}`,
        `return (function (scenario, i, count) {`,
        ...variableDeclarations.map((declaration) => `  ${declaration}`),
        `  return [${cellProbes.join(", ")}];`,
        `})(__adhocVars, __adhocI, __adhocCount);`,
      ].join("\n");

      let evaluate: ((i: number, count: number) => unknown) | null = null;
      let compileError: string | null = null;
      try {
        // eslint-disable-next-line no-new-func,typescript-eslint/no-implied-eval -- intentional: user-authored expressions in the shared hardened sandbox (see sandbox.ts)
        const fn = new Function(
          "parameters",
          "scenario",
          "__adhocI",
          "__adhocCount",
          ...HELPER_NAMES,
          body,
        ) as (...args: unknown[]) => unknown;
        evaluate = (i, countValue) =>
          runSandboxed(() =>
            fn(freeze(parameters), freeze({}), i, countValue, ...HELPER_VALUES),
          );
      } catch (error) {
        compileError = error instanceof Error ? error.message : String(error);
      }

      const indices =
        row.kind === "fixed"
          ? [rowIndex]
          : Array.from({ length: count }, (_, i) => i);
      for (const i of indices) {
        if (tokens.length >= limit) {
          break;
        }
        let probes: unknown = null;
        let rowError: string | null = compileError;
        if (evaluate && !rowError) {
          try {
            probes = evaluate(i, row.kind === "fixed" ? 1 : count);
          } catch (error) {
            rowError = error instanceof Error ? error.message : String(error);
          }
        }
        const cells = cellSources.map(({ interval }, columnIndex) => {
          if (interval !== null) {
            return { kind: "interval" as const, text: interval };
          }
          if (rowError !== null) {
            return { kind: "error" as const, text: rowError };
          }
          const probe: unknown = Array.isArray(probes)
            ? (probes as unknown[])[columnIndex]
            : null;
          if (!Array.isArray(probe)) {
            return { kind: "error" as const, text: "No value" };
          }
          const ok = probe[0] === true;
          const value: unknown = probe[1];
          return ok
            ? { kind: "value" as const, text: formatPreviewValue(value) }
            : { kind: "error" as const, text: formatPreviewValue(value) };
        });
        tokens.push({ i, rowIndex, cells });
      }
    });

    return { available: true, total, tokens };
  };
}

/**
 * The token total one place's table shows at its bottom; see
 * {@link createAdHocPlaceTotalResolver} for totalling many places of the
 * same state.
 */
export function resolveAdHocPlaceTotal(
  state: AdHocScenarioState,
  context: AdHocSynthesisContext,
  placeId: string,
): AdHocPlaceTotal {
  return createAdHocPlaceTotalResolver(state, context)(placeId);
}

// -- Synthesis ------------------------------------------------------------------

interface OptimizedEntity {
  parameterName: string;
  /** What errors and result attribution call this entity. */
  itemId: string;
  target: AdHocValueTarget;
  type: "real" | "integer" | "boolean" | "ratio";
  settings: AdHocOptimizeSettings;
  /** The kept non-optimized expression, used for the preview default. */
  expression: string;
  /** Integer counts may not go below zero. */
  minimumFloor?: number;
}

interface SynthesisPlan {
  errors: AdHocSynthesisError[];
  optimized: OptimizedEntity[];
  /** Names an optimized bound expression is forbidden to reference. */
  optimizedReferenceNames: Set<string>;
}

/** Whether a colour element's type can carry an optimization domain. */
function optimizableElementType(
  type: Color["elements"][number]["type"],
): type is "real" | "integer" | "boolean" {
  return type === "real" || type === "integer" || type === "boolean";
}

function collectPlan(
  state: AdHocScenarioState,
  context: AdHocSynthesisContext,
  includeOptimize: boolean,
): SynthesisPlan {
  const errors: AdHocSynthesisError[] = [];
  const optimized: OptimizedEntity[] = [];
  const optimizedReferenceNames = new Set<string>();
  const parameterById = new Map(
    context.netParameters.map((parameter) => [parameter.id, parameter]),
  );
  const typeById = new Map(context.types.map((type) => [type.id, type]));

  const topLevelNames = new Set<string>();
  for (const [index, variable] of state.variables.entries()) {
    const target: AdHocValueTarget = { kind: "variable", placeId: null, index };
    const nameError = validateVariableName(variable.name);
    if (nameError) {
      errors.push({
        source: "variable",
        itemId: variable.name,
        slot: { target, part: "name" },
        message: nameError,
      });
      continue;
    }
    if (topLevelNames.has(variable.name)) {
      errors.push({
        source: "variable",
        itemId: variable.name,
        slot: { target, part: "name" },
        message: `Variable "${variable.name}" is declared twice.`,
      });
      continue;
    }
    topLevelNames.add(variable.name);
    if (includeOptimize && variable.optimize) {
      optimized.push({
        parameterName: adHocParameterName.variable(
          AD_HOC_TOP_LEVEL_SCOPE,
          variable.name,
        ),
        itemId: variable.name,
        target,
        type: variable.type,
        settings: variable.optimize,
        expression: variable.expression,
      });
      optimizedReferenceNames.add(`scenario.${variable.name}`);
    }
  }

  for (const entry of state.netParameters) {
    const target: AdHocValueTarget = {
      kind: "netParameter",
      parameterId: entry.parameterId,
    };
    const parameter = parameterById.get(entry.parameterId);
    if (!parameter) {
      errors.push({
        source: "netParameter",
        itemId: entry.parameterId,
        slot: { target, part: "expression" },
        message: `Net parameter "${entry.parameterId}" does not exist.`,
      });
      continue;
    }
    if (includeOptimize && entry.optimize) {
      optimized.push({
        parameterName: adHocParameterName.netParameter(parameter.variableName),
        itemId: parameter.id,
        target,
        type: parameter.type,
        settings: entry.optimize,
        expression:
          entry.expression.trim() === ""
            ? parameter.defaultValue
            : entry.expression,
      });
      optimizedReferenceNames.add(`parameters.${parameter.variableName}`);
    }
  }

  // The generated initial state is keyed by place name — the one key
  // `compileScenario` resolves — so two participating places sharing a name
  // would silently collapse into one entry.
  const usedPlaceNames = new Map<string, string>();

  for (const [placeId, placeState] of Object.entries(state.places)) {
    const placeKey = adHocPlaceKey(context.places, placeId);
    const place = context.places.find((candidate) => candidate.id === placeId);
    if (!place) {
      errors.push({
        source: "cell",
        itemId: placeId,
        slot: {
          target: { kind: "count", placeId, row: null },
          part: "expression",
        },
        message: `Place "${placeId}" does not exist.`,
      });
      continue;
    }

    const nameHolder = usedPlaceNames.get(place.name);
    if (nameHolder !== undefined && nameHolder !== placeId) {
      errors.push({
        source: "count",
        itemId: placeId,
        slot: {
          target: { kind: "count", placeId, row: null },
          part: "expression",
        },
        message: `Two places are named "${place.name}"; rename one — the generated initial state is keyed by place name.`,
      });
      continue;
    }
    usedPlaceNames.set(place.name, placeId);

    if (placeState.kind === "uncoloured") {
      if (includeOptimize && placeState.count.optimize) {
        optimized.push({
          parameterName: adHocParameterName.count(placeKey),
          itemId: placeId,
          target: { kind: "count", placeId, row: null },
          type: "integer",
          settings: placeState.count.optimize,
          expression: placeState.count.expression,
          minimumFloor: 0,
        });
      }
      continue;
    }

    const colour = place.colorId ? typeById.get(place.colorId) : undefined;
    const elements = colour?.elements ?? [];
    if (elements.length === 0) {
      errors.push({
        source: "cell",
        itemId: placeId,
        slot: {
          target: { kind: "count", placeId, row: null },
          part: "expression",
        },
        message: `Place "${place.name}" has no colour elements; use an uncoloured entry.`,
      });
      continue;
    }
    const elementByName = new Map(
      elements.map((element, index) => [element.name, { element, index }]),
    );

    const placeVariableNames = new Set<string>();
    for (const [index, variable] of placeState.variables.entries()) {
      const target: AdHocValueTarget = { kind: "variable", placeId, index };
      const nameError = validateVariableName(variable.name);
      if (nameError) {
        errors.push({
          source: "variable",
          itemId: variable.name,
          slot: { target, part: "name" },
          message: nameError,
        });
        continue;
      }
      if (topLevelNames.has(variable.name)) {
        errors.push({
          source: "variable",
          itemId: variable.name,
          slot: { target, part: "name" },
          message: `Variable "${variable.name}" in place "${place.name}" shadows a top-level Variable.`,
        });
        continue;
      }
      if (placeVariableNames.has(variable.name)) {
        errors.push({
          source: "variable",
          itemId: variable.name,
          slot: { target, part: "name" },
          message: `Variable "${variable.name}" is declared twice in place "${place.name}".`,
        });
        continue;
      }
      placeVariableNames.add(variable.name);
      if (includeOptimize && variable.optimize) {
        optimized.push({
          parameterName: adHocParameterName.variable(placeKey, variable.name),
          itemId: variable.name,
          target,
          type: variable.type,
          settings: variable.optimize,
          expression: variable.expression,
        });
        optimizedReferenceNames.add(variable.name);
      }
    }

    for (const [field, shared] of Object.entries(placeState.sharedColumns)) {
      const named = elementByName.get(field);
      // A share whose element was renamed or removed supersedes nothing and
      // has no slot to carry an error, so it is ignored rather than fatal.
      if (!named) {
        continue;
      }
      const target: AdHocValueTarget = {
        kind: "column",
        placeId,
        column: named.index,
      };
      if (!includeOptimize || !shared.optimize) {
        continue;
      }
      if (!optimizableElementType(named.element.type)) {
        errors.push({
          source: "cell",
          itemId: adHocParameterName.column(placeKey, field),
          slot: { target, part: "expression" },
          message: `Column "${field}" holds ${named.element.type} values, which cannot be optimized.`,
        });
        continue;
      }
      optimized.push({
        parameterName: adHocParameterName.column(placeKey, field),
        itemId: adHocParameterName.column(placeKey, field),
        target,
        type: named.element.type,
        settings: shared.optimize,
        expression: shared.expression,
      });
    }

    for (const [rowIndex, row] of placeState.rows.entries()) {
      if (includeOptimize && row.kind === "template" && row.count.optimize) {
        optimized.push({
          parameterName: adHocParameterName.count(placeKey, rowIndex),
          itemId: adHocParameterName.count(placeKey, rowIndex),
          target: { kind: "count", placeId, row: rowIndex },
          type: "integer",
          settings: row.count.optimize,
          expression: row.count.expression,
          minimumFloor: 0,
        });
      }

      for (const [columnIndex, cell] of row.cells.entries()) {
        const element = elements[columnIndex];
        const target: AdHocValueTarget = {
          kind: "cell",
          placeId,
          row: rowIndex,
          column: columnIndex,
        };
        if (!element) {
          errors.push({
            source: "cell",
            itemId: `${placeKey}.r${rowIndex}`,
            slot: { target, part: "expression" },
            message: `Row ${rowIndex} of place "${place.name}" has more cells than colour elements.`,
          });
          break;
        }
        // A shared column supersedes its cells: their Optimize state is kept
        // for restore but neither honored nor reported while shared.
        if (placeState.sharedColumns[element.name]) {
          continue;
        }
        if (!includeOptimize || !cell.optimize) {
          continue;
        }
        if (!optimizableElementType(element.type)) {
          errors.push({
            source: "cell",
            itemId: adHocParameterName.cell(placeKey, rowIndex, element.name),
            slot: { target, part: "expression" },
            message: `Cell "${element.name}" holds a ${element.type} value, which cannot be optimized.`,
          });
          continue;
        }
        optimized.push({
          parameterName: adHocParameterName.cell(
            placeKey,
            rowIndex,
            element.name,
          ),
          itemId: adHocParameterName.cell(placeKey, rowIndex, element.name),
          target,
          type: element.type,
          settings: cell.optimize,
          expression: cell.expression,
        });
      }
    }
  }

  return { errors, optimized, optimizedReferenceNames };
}

/**
 * Builds the generated parameters and their optimization domains. Bounds must
 * resolve to constants here — at study creation — so they are evaluated in a
 * scope holding net parameter defaults and the non-optimized top-level
 * Variables, and an optimized bound may not reference an optimized entity.
 */
function resolveOptimized(
  plan: SynthesisPlan,
  state: AdHocScenarioState,
  context: AdHocSynthesisContext,
): {
  scenarioParameters: ScenarioParameter[];
  optimizedFields: AdHocOptimizedField[];
} {
  const scenarioParameters: ScenarioParameter[] = [];
  const optimizedFields: AdHocOptimizedField[] = [];

  const parameterDefaults = netParameterDefaults(context);
  const constants = constantVariables(state);

  const evaluateBound = (
    entity: OptimizedEntity,
    part: "min" | "max" | "step",
    label: string,
    expression: string,
  ): number | null => {
    for (const identifier of referencedNames(expression)) {
      if (plan.optimizedReferenceNames.has(identifier)) {
        plan.errors.push({
          source: "bounds",
          itemId: entity.parameterName,
          slot: { target: entity.target, part },
          message: `The ${label} of "${entity.itemId}" references "${identifier}", which is itself optimized; bounds must be constant.`,
        });
        return null;
      }
    }
    try {
      const value = evaluateConstant(expression, parameterDefaults, constants);
      if (typeof value !== "number" || !Number.isFinite(value)) {
        plan.errors.push({
          source: "bounds",
          itemId: entity.parameterName,
          slot: { target: entity.target, part },
          message: `The ${label} of "${entity.itemId}" evaluated to ${String(value)}, expected a finite number.`,
        });
        return null;
      }
      return value;
    } catch (error) {
      plan.errors.push({
        source: "bounds",
        itemId: entity.parameterName,
        slot: { target: entity.target, part },
        message: `The ${label} of "${entity.itemId}": ${error instanceof Error ? error.message : String(error)}`,
      });
      return null;
    }
  };

  // Parameter names embed sanitized user text (place names, Variable
  // names), so distinct sources can collapse onto one identifier — e.g.
  // places named `Pumps 2` and `Pumps~2`. Silent collision would fuse two
  // optimized fields into one parameter.
  const seenParameterNames = new Map<string, OptimizedEntity>();
  for (const entity of plan.optimized) {
    const holder = seenParameterNames.get(entity.parameterName);
    if (holder) {
      plan.errors.push({
        source: "bounds",
        itemId: entity.parameterName,
        slot: { target: entity.target, part: "min" },
        message: `"${entity.itemId}" and "${holder.itemId}" both map to the generated parameter "${entity.parameterName}"; rename one so they stay distinct.`,
      });
      continue;
    }
    seenParameterNames.set(entity.parameterName, entity);

    let domain: PetrinautOptimizationDomain;
    let fallbackDefault = 0;

    if (entity.type === "boolean") {
      domain = { kind: "boolean" };
    } else {
      const minimum = evaluateBound(
        entity,
        "min",
        "minimum",
        entity.settings.min,
      );
      const maximum = evaluateBound(
        entity,
        "max",
        "maximum",
        entity.settings.max,
      );
      if (minimum === null || maximum === null) {
        continue;
      }
      if (minimum >= maximum) {
        plan.errors.push({
          source: "bounds",
          itemId: entity.parameterName,
          slot: { target: entity.target, part: "max" },
          message: `"${entity.itemId}" needs its maximum above its minimum (got ${minimum} and ${maximum}).`,
        });
        continue;
      }
      if (entity.settings.scale === "log" && minimum <= 0) {
        plan.errors.push({
          source: "bounds",
          itemId: entity.parameterName,
          slot: { target: entity.target, part: "min" },
          message: `"${entity.itemId}" uses a logarithmic scale, which needs a positive minimum.`,
        });
        continue;
      }
      if (entity.minimumFloor !== undefined && minimum < entity.minimumFloor) {
        plan.errors.push({
          source: "bounds",
          itemId: entity.parameterName,
          slot: { target: entity.target, part: "min" },
          message: `"${entity.itemId}" cannot go below ${entity.minimumFloor}.`,
        });
        continue;
      }
      if (entity.type === "ratio" && (minimum < 0 || maximum > 1)) {
        plan.errors.push({
          source: "bounds",
          itemId: entity.parameterName,
          slot: { target: entity.target, part: minimum < 0 ? "min" : "max" },
          message: `"${entity.itemId}" is a ratio, so its bounds must stay between 0 and 1.`,
        });
        continue;
      }
      if (entity.type === "integer") {
        const step = entity.settings.step
          ? evaluateBound(entity, "step", "step", entity.settings.step)
          : 1;
        if (step === null) {
          continue;
        }
        if (
          !Number.isInteger(minimum) ||
          !Number.isInteger(maximum) ||
          !Number.isInteger(step) ||
          step <= 0
        ) {
          plan.errors.push({
            source: "bounds",
            itemId: entity.parameterName,
            slot: { target: entity.target, part: "min" },
            message: `"${entity.itemId}" needs integer bounds and a positive integer step.`,
          });
          continue;
        }
        if ((maximum - minimum) % step !== 0) {
          plan.errors.push({
            source: "bounds",
            itemId: entity.parameterName,
            slot: { target: entity.target, part: "step" },
            message: `"${entity.itemId}" needs a step that divides its range exactly, so the maximum is reachable.`,
          });
          continue;
        }
        if (entity.settings.scale === "log" && step !== 1) {
          plan.errors.push({
            source: "bounds",
            itemId: entity.parameterName,
            slot: { target: entity.target, part: "step" },
            message: `"${entity.itemId}" uses a logarithmic integer scale, which requires a step of 1.`,
          });
          continue;
        }
        domain = {
          kind: "integer",
          minimum,
          maximum,
          step,
          scale: entity.settings.scale,
        };
      } else {
        domain = {
          kind: "continuous",
          minimum,
          maximum,
          scale: entity.settings.scale,
        };
      }
      fallbackDefault =
        entity.type === "integer"
          ? Math.round((minimum + maximum) / 2)
          : (minimum + maximum) / 2;
    }

    // The preview default is the kept expression's current value where it is
    // already a constant, so running the fabricated scenario standalone shows
    // exactly what the user typed; otherwise the domain midpoint stands in.
    let defaultValue = fallbackDefault;
    try {
      const current = evaluateConstant(
        entity.expression,
        parameterDefaults,
        constants,
      );
      if (typeof current === "number" && Number.isFinite(current)) {
        defaultValue =
          entity.type === "integer" ? Math.round(current) : current;
      } else if (typeof current === "boolean") {
        defaultValue = current ? 1 : 0;
      }
    } catch {
      // Not a constant (it references `i`, a per-place Variable, …).
    }
    // The manifest rejects a ratio parameter whose default leaves 0..1, and
    // the bounds check above cannot see the kept value; reporting it at the
    // expression fails the form instead of the creation that follows.
    if (entity.type === "ratio" && (defaultValue < 0 || defaultValue > 1)) {
      plan.errors.push({
        source: "variable",
        itemId: entity.itemId,
        slot: { target: entity.target, part: "expression" },
        message: `"${entity.itemId}" is a ratio, so its value must stay between 0 and 1 (got ${defaultValue}).`,
      });
      continue;
    }

    scenarioParameters.push({
      type: entity.type,
      identifier: entity.parameterName,
      default: defaultValue,
    });
    optimizedFields.push({
      parameterName: entity.parameterName,
      label: adHocTargetLabel(entity.target, state, context),
      target: entity.target,
      domain,
      default: defaultValue,
    });
  }

  return { scenarioParameters, optimizedFields };
}

/**
 * The parameter identifier an exposed Variable maps to. Scenario parameter
 * identifiers are snake_case by convention (and by schema), while Variable
 * names are arbitrary JS identifiers, so the mapping snakifies:
 * `basePressure` → `base_pressure`. A name that cannot map (or that
 * collides with another exposed Variable's mapping) is a synthesis error.
 */
export const adHocExposedParameterIdentifier = (name: string): string =>
  name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replaceAll("$", "_")
    .toLowerCase()
    .replace(/^_+/, "");

const SNAKE_CASE_IDENTIFIER = /^[a-z][a-z0-9_]*$/;

/**
 * The scenario parameters for the exposed Variables: one per exposed
 * top-level Variable, named after it (snakified), defaulting to its
 * expression's value. The expression must resolve to a constant — a
 * parameter's default is a plain number. A Variable an optimization
 * synthesis resolves as optimized is skipped: Optimize wins, and its
 * generated parameter already carries the value.
 */
function resolveExposed(
  plan: SynthesisPlan,
  state: AdHocScenarioState,
  context: AdHocSynthesisContext,
  includeOptimize: boolean,
): ScenarioParameter[] {
  const scenarioParameters: ScenarioParameter[] = [];
  const parameterDefaults = netParameterDefaults(context);
  const constants = constantVariables(state);

  const takenIdentifiers = new Set<string>();
  for (const [index, variable] of state.variables.entries()) {
    if (!variable.exposed || (includeOptimize && variable.optimize)) {
      continue;
    }
    const target: AdHocValueTarget = { kind: "variable", placeId: null, index };
    const identifier = adHocExposedParameterIdentifier(variable.name);
    if (!SNAKE_CASE_IDENTIFIER.test(identifier)) {
      plan.errors.push({
        source: "variable",
        itemId: variable.name,
        slot: { target, part: "name" },
        message: `Variable "${variable.name}" cannot be exposed: its name does not map to a snake_case parameter identifier. Rename it.`,
      });
      continue;
    }
    // Mirrors the scenario schema's refinement: identifiers key
    // scenario-parameter records, and `prototype`/`constructor` are the
    // all-lowercase Object.prototype members the snake_case rule admits.
    // Without this the form validates clean and only the save-time schema
    // parse rejects.
    if (isDangerousRecordKey(identifier)) {
      plan.errors.push({
        source: "variable",
        itemId: variable.name,
        slot: { target, part: "name" },
        message: `Variable "${variable.name}" cannot be exposed: "${identifier}" is a reserved JavaScript property name. Rename it.`,
      });
      continue;
    }
    if (takenIdentifiers.has(identifier)) {
      plan.errors.push({
        source: "variable",
        itemId: variable.name,
        slot: { target, part: "name" },
        message: `Variable "${variable.name}" cannot be exposed: another exposed Variable already maps to the parameter identifier "${identifier}".`,
      });
      continue;
    }
    takenIdentifiers.add(identifier);
    let defaultValue: number;
    try {
      const value = evaluateConstant(
        variable.expression,
        parameterDefaults,
        constants,
      );
      if (typeof value === "boolean") {
        defaultValue = value ? 1 : 0;
      } else if (typeof value === "number" && Number.isFinite(value)) {
        defaultValue = variable.type === "integer" ? Math.round(value) : value;
      } else {
        plan.errors.push({
          source: "variable",
          itemId: variable.name,
          slot: { target, part: "expression" },
          message: `Variable "${variable.name}" is exposed as a scenario parameter, but its expression evaluated to ${String(value)}, expected a finite number.`,
        });
        continue;
      }
    } catch (error) {
      plan.errors.push({
        source: "variable",
        itemId: variable.name,
        slot: { target, part: "expression" },
        message: `Variable "${variable.name}" is exposed as a scenario parameter, so its expression must resolve to a constant: ${error instanceof Error ? error.message : String(error)}`,
      });
      continue;
    }
    if (variable.type === "ratio" && (defaultValue < 0 || defaultValue > 1)) {
      plan.errors.push({
        source: "variable",
        itemId: variable.name,
        slot: { target, part: "expression" },
        message: `Variable "${variable.name}" is a ratio exposed as a scenario parameter, so its value must stay between 0 and 1 (got ${defaultValue}).`,
      });
      continue;
    }
    scenarioParameters.push({
      type: variable.type,
      identifier,
      default: defaultValue,
    });
  }

  return scenarioParameters;
}

// -- Code generation --------------------------------------------------------------
//
// The generated code targets the HIR scenario subset (`lowerScenarioToHir`):
// const bindings, `range(...).map(...)`, `.concat(...)`, ternaries, record
// and array literals — no loops, no mutation, no helper closures. The
// ambient `scenario` object (which carries the generated and exposed
// parameters) may only be read as literal property accesses, so parameter
// reads are captured into locals FIRST, and the top-level Variables then
// shadow `scenario` with a local record so user expressions keep reading
// `scenario.<variable>` exactly as scenario code reads scenario parameters.

/** A reference to `scenario.<name>` that another Variable's expression holds. */
const variableReferencePattern = (name: string): RegExp =>
  new RegExp(
    String.raw`(?<![.\w$])scenario\s*\.\s*${escapeForPattern(name)}(?![A-Za-z0-9_$])`,
    "g",
  );

/**
 * How each top-level Variable's value is produced, in declaration order:
 * an ambient parameter read (optimized/exposed) or its expression with
 * references to EARLIER Variables replaced by their productions. A
 * reference to itself or a later sibling is left as `scenario.<name>` and
 * fails scenario compilation as an unknown scenario parameter, unattributed
 * to a slot — the form's LSP declares every top-level Variable in
 * `scenario`, so the editor does not flag it.
 */
interface VariableProduction {
  name: string;
  /** The ambient parameter this Variable reads, if optimized/exposed. */
  parameterName: string | null;
  /** Expression with earlier-Variable references inlined (plain Variables). */
  inlinedExpression: string;
}

function variableProductions(
  state: AdHocScenarioState,
  includeOptimize: boolean,
): VariableProduction[] {
  const productions: VariableProduction[] = [];
  for (const variable of state.variables) {
    const parameterName =
      includeOptimize && variable.optimize
        ? adHocParameterName.variable(AD_HOC_TOP_LEVEL_SCOPE, variable.name)
        : variable.exposed
          ? adHocExposedParameterIdentifier(variable.name)
          : null;
    let inlinedExpression = variable.expression;
    if (parameterName === null) {
      for (const earlier of productions) {
        inlinedExpression = inlinedExpression.replace(
          variableReferencePattern(earlier.name),
          () =>
            earlier.parameterName
              ? `scenario.${earlier.parameterName}`
              : `(${earlier.inlinedExpression})`,
        );
      }
    }
    productions.push({ name: variable.name, parameterName, inlinedExpression });
  }
  return productions;
}

/**
 * Rewrites a net-parameter override expression so it may read the top-level
 * Variables as `scenario.<name>`. Override expressions are single
 * expressions (no statement scope to shadow in), so each Variable reference
 * is substituted with its production. Unlike a Variable's own expression —
 * where a forward reference to a later sibling fails type checking — an
 * override may read ANY top-level Variable: by the time an override is
 * conceptually evaluated, every Variable exists. Substitution is textual,
 * so deeply chained Variables can expand large; in practice the size is
 * bounded by what fits in the form's editors.
 */
function inlineVariablesIntoOverride(
  expression: string,
  state: AdHocScenarioState,
  includeOptimize: boolean,
): string {
  let out = expression;
  for (const production of variableProductions(state, includeOptimize)) {
    out = out.replace(variableReferencePattern(production.name), () =>
      production.parameterName
        ? `scenario.${production.parameterName}`
        : `(${production.inlinedExpression})`,
    );
  }
  return out;
}

/**
 * A dynamic row's count may read the place's Variables, but only ones whose
 * values don't vary per token — the count runs once, before any row exists,
 * with no `i` or `count` in scope. Violations error at the count's slot.
 */
function collectCountErrors(
  plan: SynthesisPlan,
  state: AdHocScenarioState,
  context: AdHocSynthesisContext,
  includeOptimize: boolean,
): void {
  for (const [placeId, placeState] of Object.entries(state.places)) {
    if (placeState.kind !== "coloured") {
      continue;
    }
    const place = context.places.find((candidate) => candidate.id === placeId);
    if (!place) {
      continue;
    }
    const placeKey = adHocPlaceKey(context.places, placeId);
    const productions = placeVariableProductions(
      placeState,
      placeKey,
      includeOptimize,
    );
    for (const [rowIndex, row] of placeState.rows.entries()) {
      if (row.kind !== "template") {
        continue;
      }
      if (includeOptimize && row.count.optimize) {
        // The count is a generated parameter; its expression is retained
        // text, not evaluated.
        continue;
      }
      const target: AdHocValueTarget = {
        kind: "count",
        placeId,
        row: rowIndex,
      };
      const references = referencedNames(row.count.expression);
      if (references.has("i") || references.has("count")) {
        plan.errors.push({
          source: "count",
          itemId: adHocParameterName.count(placeKey, rowIndex),
          slot: { target, part: "expression" },
          message: `The count of item ${rowIndex + 1} in "${place.name}" cannot read \`i\` or \`count\` — the count is what defines them.`,
        });
        continue;
      }
      const rowDependent = productions.find(
        (production) =>
          production.rowDependent && references.has(production.name),
      );
      if (rowDependent) {
        plan.errors.push({
          source: "count",
          itemId: adHocParameterName.count(placeKey, rowIndex),
          slot: { target, part: "expression" },
          message: `The count of item ${rowIndex + 1} in "${place.name}" reads "${rowDependent.name}", whose value uses \`i\` or \`count\` — a count cannot vary per token.`,
        });
      }
    }
  }
}

function generateInitialStateCode(
  state: AdHocScenarioState,
  context: AdHocSynthesisContext,
  includeOptimize: boolean,
): string {
  const typeById = new Map(context.types.map((type) => [type.id, type]));

  // Ambient parameter reads happen before the Variables shadow `scenario`:
  // each needed parameter is captured into a local once.
  const parameterCaptures = new Map<string, string>();
  const captureParameter = (parameterName: string): string => {
    let alias = parameterCaptures.get(parameterName);
    if (!alias) {
      alias = `__adhocParam${parameterCaptures.size}`;
      parameterCaptures.set(parameterName, alias);
    }
    return alias;
  };
  const source = (value: AdHocValue, parameterName: string): string =>
    includeOptimize && value.optimize
      ? captureParameter(parameterName)
      : `(${value.expression})`;

  const productions = variableProductions(state, includeOptimize);
  const variableLines = productions.map((production, index) => {
    const valueSource = production.parameterName
      ? captureParameter(production.parameterName)
      : `(${production.inlinedExpression})`;
    return `const __adhocVar${index} = ${valueSource};`;
  });
  const shadowLine =
    productions.length > 0
      ? `const scenario = { ${productions
          .map(
            (production, index) =>
              `${JSON.stringify(production.name)}: __adhocVar${index}`,
          )
          .join(", ")} };`
      : null;

  const countLines: string[] = [];
  const placeEntries: string[] = [];

  for (const [placeId, placeState] of Object.entries(state.places)) {
    const place = context.places.find((candidate) => candidate.id === placeId);
    if (!place) {
      continue;
    }
    const placeKey = adHocPlaceKey(context.places, placeId);
    const outKey = JSON.stringify(place.name);

    if (placeState.kind === "uncoloured") {
      placeEntries.push(
        `  ${outKey}: ${source(placeState.count, adHocParameterName.count(placeKey))},`,
      );
      continue;
    }

    const elements = place.colorId
      ? (typeById.get(place.colorId)?.elements ?? [])
      : [];

    const placeProductions = placeVariableProductions(
      placeState,
      placeKey,
      includeOptimize,
    );

    // Per-place Variables are per-row intermediates: they may read `i` (the
    // design deliberately allows it), so they are declared inside each row's
    // scope, after `i` and `count` exist, not once per place.
    const variableDeclarations = placeState.variables.map(
      (variable) =>
        `const ${variable.name} = ${source(
          variable,
          adHocParameterName.variable(placeKey, variable.name),
        )};`,
    );

    const rowObject = (row: AdHocRow, rowIndex: number): string => {
      // A row can be shorter than the colour (an element added after the
      // row existed): the missing tail still gets its fields, so a shared
      // column applies there too instead of silently falling back to the
      // element's compile-time default.
      const width = Math.max(row.cells.length, elements.length);
      const fields = Array.from({ length: width }, (_, columnIndex) => {
        const cell = row.cells[columnIndex];
        const element = elements[columnIndex];
        const name = element ? element.name : `__column${columnIndex}`;
        const shared = placeState.sharedColumns[name];
        const cellSource = shared
          ? source(shared, adHocParameterName.column(placeKey, name))
          : cell
            ? source(cell, adHocParameterName.cell(placeKey, rowIndex, name))
            : adHocNeutralExpression(element ? element.type : "real");
        return `${JSON.stringify(name)}: ${cellSource}`;
      });
      return `{ ${fields.join(", ")} }`;
    };

    const rowArrays = placeState.rows.map((row, rowIndex) => {
      if (row.kind === "template") {
        // Numbered, never name-derived: two places whose names sanitize
        // alike ("Bay A" / "Bay-A") must not share an alias — sequential
        // let-bindings would silently make both read the last one.
        const countAlias = `__adhocCount${countLines.length}`;
        // Counts run once, at the top level (after the scenario shadow):
        // references to the place's Variables are inlined — they only exist
        // inside each row's scope — with optimized ones reading their
        // generated parameter through a pre-shadow capture.
        const countSource =
          includeOptimize && row.count.optimize
            ? captureParameter(adHocParameterName.count(placeKey, rowIndex))
            : `(${inlinePlaceVariables(
                row.count.expression,
                placeProductions,
                captureParameter,
              )})`;
        countLines.push(
          `const ${countAlias} = Math.max(0, Math.round(${countSource}));`,
        );
        return [
          `range(${countAlias}).map((i) => {`,
          `      const count = ${countAlias};`,
          ...variableDeclarations.map((declaration) => `      ${declaration}`),
          `      return ${rowObject(row, rowIndex)};`,
          `    })`,
        ].join("\n");
      }
      return [
        `range(${rowIndex}, ${rowIndex + 1}).map((i) => {`,
        `      const count = 1;`,
        ...variableDeclarations.map((declaration) => `      ${declaration}`),
        `      return ${rowObject(row, rowIndex)};`,
        `    })`,
      ].join("\n");
    });

    const rowsSource =
      rowArrays.length === 0
        ? "[]"
        : rowArrays.length === 1
          ? rowArrays[0]!
          : `${rowArrays[0]!}${rowArrays
              .slice(1)
              .map((part) => `.concat(${part})`)
              .join("")}`;
    placeEntries.push(`  ${outKey}: ${rowsSource},`);
  }

  const captureLines = [...parameterCaptures.entries()].map(
    ([parameterName, alias]) => `const ${alias} = scenario.${parameterName};`,
  );

  return [
    ...captureLines,
    ...variableLines,
    ...(shadowLine ? [shadowLine] : []),
    ...countLines,
    "return {",
    ...placeEntries,
    "};",
  ].join("\n");
}

function synthesize(
  state: AdHocScenarioState,
  context: AdHocSynthesisContext,
  includeOptimize: boolean,
):
  | { ok: true; output: AdHocSynthesisOutput }
  | { ok: false; errors: AdHocSynthesisError[] } {
  const normalized = withNeutralAdHocExpressions(
    state,
    context,
    includeOptimize,
  );
  const plan = collectPlan(normalized, context, includeOptimize);
  collectCountErrors(plan, normalized, context, includeOptimize);
  const exposedParameters = resolveExposed(
    plan,
    normalized,
    context,
    includeOptimize,
  );
  const { scenarioParameters: optimizedParameters, optimizedFields } =
    includeOptimize
      ? resolveOptimized(plan, normalized, context)
      : { scenarioParameters: [], optimizedFields: [] };
  const scenarioParameters = [...exposedParameters, ...optimizedParameters];
  // Exposed identifiers are user-derived, generated ones sanitize user text
  // under the `adhoc_` prefix — an exposed Variable named e.g.
  // `adhocParamRate` can still collide with a generated parameter.
  const exposedIdentifiers = new Set(
    exposedParameters.map((parameter) => parameter.identifier),
  );
  for (const field of optimizedFields) {
    if (exposedIdentifiers.has(field.parameterName)) {
      plan.errors.push({
        source: "variable",
        itemId: field.parameterName,
        slot: { target: field.target, part: "name" },
        message: `An exposed Variable and "${field.label}" both map to the parameter identifier "${field.parameterName}"; rename one.`,
      });
    }
  }

  if (plan.errors.length > 0) {
    return { ok: false, errors: plan.errors };
  }

  const parameterById = new Map(
    context.netParameters.map((parameter) => [parameter.id, parameter]),
  );
  const parameterOverrides: Record<string, string> = {};
  for (const entry of normalized.netParameters) {
    const parameter = parameterById.get(entry.parameterId);
    if (!parameter) {
      continue;
    }
    if (includeOptimize && entry.optimize) {
      parameterOverrides[entry.parameterId] =
        `scenario.${adHocParameterName.netParameter(parameter.variableName)}`;
    } else if (entry.expression.trim() !== "") {
      parameterOverrides[entry.parameterId] = inlineVariablesIntoOverride(
        entry.expression,
        normalized,
        includeOptimize,
      );
    }
  }

  const scenario: Scenario = {
    id: toPetrinautId("adhoc-scenario"),
    name: "Ad-hoc scenario",
    scenarioParameters,
    parameterOverrides,
    initialState: {
      type: "code",
      content: generateInitialStateCode(normalized, context, includeOptimize),
    },
  };

  return { ok: true, output: { scenario, optimizedFields } };
}

/**
 * Compiles the form state into a plain scenario, ignoring Optimize toggles.
 * The result feeds `compileScenario` and is never persisted.
 */
export function synthesizeAdHocScenario(
  state: AdHocScenarioState,
  context: AdHocSynthesisContext,
): SynthesizeAdHocScenarioOutcome {
  const outcome = synthesize(state, context, false);
  return outcome.ok ? { ok: true, scenario: outcome.output.scenario } : outcome;
}

/**
 * Compiles the form state into a scenario whose Optimize selections became
 * generated scenario parameters, plus one {@link AdHocOptimizedField} per
 * selection. Pass the fields through {@link adHocOptimizationBindings} for a
 * manifest's `parameterBindings`; the scenario is never persisted.
 */
export function synthesizeAdHocOptimization(
  state: AdHocScenarioState,
  context: AdHocSynthesisContext,
): SynthesizeAdHocOptimizationOutcome {
  return synthesize(state, context, true);
}
