/**
 * Everything the form provides to the slots beneath it, so per-slot
 * components carry only their own value and location:
 *
 * - the whole form state and the net context, for attribution labels and
 *   place totals;
 * - what the selection toggle means in this consumer, if it exists at all;
 * - the LSP session the slots' Monaco documents belong to;
 * - per-slot error lookup, joining synthesis errors with LSP diagnostics
 *   through `adHocSlotKey`.
 */

import { createContext } from "react";

import { EMPTY_AD_HOC_HIGHLIGHT } from "./dependency-highlight";

import type { AdHocFocusTarget, AdHocHighlight } from "./dependency-highlight";
import type {
  AdHocAction,
  AdHocPlaceTotal,
  AdHocScenarioState,
  AdHocTokenPreview,
  AdHocSlot,
  AdHocSynthesisContext,
  AdHocValueTarget,
} from "@hashintel/petrinaut-core";

/**
 * What selecting a value means in this consumer: nothing; marking a numeric
 * value's interval for an experiment — the toggle reads "Optimize" when the
 * in-browser optimizer will search it, "Sweep" when the sweep waits for a
 * selection (Min and Max, nothing else); or exposing a top-level Variable as
 * a scenario parameter the saved scenario's users can tune.
 */
export type AdHocFormSelection = "none" | "optimize" | "sweep" | "expose";

/** The visible name of the selection toggle. */
export const adHocSelectionText = (selection: AdHocFormSelection): string => {
  switch (selection) {
    case "expose":
      return "Scenario Parameter";
    case "sweep":
      return "Sweep";
    default:
      return "Optimize";
  }
};

/** Whether the selection marks an interval on a value slot ("optimize" or "sweep"). */
export const adHocIntervalSelection = (
  selection: AdHocFormSelection,
): selection is "optimize" | "sweep" =>
  selection === "optimize" || selection === "sweep";

/**
 * Whether a value of this domain can carry a selection in this consumer. An
 * interval needs a number: real, integer, ratio or count. Text and boolean
 * values never carry one: synthesis reports them at the slot when a stale
 * toggle is on.
 */
export const adHocSelectionApplies = (
  selection: AdHocFormSelection,
  kind: "real" | "integer" | "boolean" | "ratio" | "string" | "uuid" | "count",
): boolean =>
  adHocIntervalSelection(selection) &&
  (kind === "real" ||
    kind === "integer" ||
    kind === "ratio" ||
    kind === "count");

/**
 * What the form lets the user change. "author" is the full editor. "run"
 * shows a saved scenario for a run: only the exposed top-level Variables
 * (the scenario's parameters) accept value edits; auxiliary Variables are
 * hidden, and everything else is read-only yet stays keyboard-navigable
 * and selectable.
 */
export type AdHocFormMode = "author" | "run";

export interface AdHocFormServices {
  /** What the form lets the user change; see {@link AdHocFormMode}. */
  mode: AdHocFormMode;
  /** Whether the host shows a Variables section; false hides the Parameters rows' Variable tick boxes. */
  withVariables: boolean;
  /**
   * In run mode, whether the places' counts (an uncoloured place's count, a
   * coloured place's Static / Dynamic switch and dynamic count) still take
   * edits. An experiment copies a scenario's initial state and may move its
   * counts; the tokens themselves stay the scenario's.
   */
  countsEditable: boolean;
  expressionFor: (target: AdHocValueTarget) => string | undefined;
  /** The whole form state, as currently edited. */
  formState: AdHocScenarioState;
  /**
   * The one write path: every edit is a serializable action applied by the
   * pure reducer in petrinaut-core and recorded as an undo step. A batch of
   * actions applies in order and records one step.
   */
  dispatch: (action: AdHocAction | AdHocAction[]) => void;
  /** The net the form resolves names and types against. */
  synthesisContext: AdHocSynthesisContext;
  /** What selecting a value means here; "none" hides the toggles. */
  selection: AdHocFormSelection;
  /** The ad-hoc LSP session id, or empty when no language client is wired. */
  sessionId: string;
  /** The first error attached to a slot: a synthesis error, else an LSP diagnostic. */
  errorFor: (slot: AdHocSlot) => string | undefined;
  /** The Monaco document URI for a slot ("" when no session is wired). */
  uriFor: (slot: AdHocSlot) => string;
  /**
   * The user-facing path of a value (`Space › item 0 › x`), from an index
   * the form builds once per render rather than per slot.
   */
  labelFor: (target: AdHocValueTarget) => string;
  /**
   * A place's token total, from one normalization of the whole state per
   * render rather than one per place.
   */
  placeTotal: (placeId: string) => AdHocPlaceTotal;
  /**
   * A coloured place's per-token view — one row per token with evaluated
   * cells — built on demand, since evaluating is the expensive part.
   */
  tokenPreview: (placeId: string) => AdHocTokenPreview;
  /** The rows and cells connected to the focused value. */
  highlight: AdHocHighlight;
  /**
   * The top-level Variables some expression reads as `scenario.<name>`;
   * a Variable outside the set is flagged as changing nothing.
   */
  referencedVariableNames: ReadonlySet<string>;
  /** Reports which value or row holds focus, driving the highlight. */
  setFocusedValue: React.Dispatch<
    React.SetStateAction<AdHocFocusTarget | null>
  >;
  /**
   * Re-prints a valid expression canonically (via the language worker).
   * Resolves null when the code does not lower — the text stays untouched.
   */
  formatExpression: (code: string) => Promise<string | null>;
  /**
   * The embedded rendering (a host-driven `renderLayout`): smaller place
   * titles, tighter spacing — for hosts that show the form inside an
   * already-dense panel.
   */
  dense: boolean;
  /** Whether coloured place cards start collapsed; defaults to `dense`. */
  placesCollapsed: boolean;
  /**
   * Places that require initial values but hold none, flagged on their
   * cards once the host asks for it (a create attempt).
   */
  missingRequiredPlaceIds: ReadonlySet<string>;
  /**
   * The form root's key guards, re-attached by content that portals
   * outside the root (the value-editor slab): `capture` is the undo/redo
   * capture, `bubble` stops Delete/Backspace from reaching host shortcuts.
   * Without them, keys pressed on the slab's non-Monaco controls would
   * bypass form undo and hit the canvas.
   */
  overlayKeyDown: {
    capture: (event: React.KeyboardEvent) => void;
    bubble: (event: React.KeyboardEvent) => void;
  };
}

export const AdHocFormContext = createContext<AdHocFormServices>({
  mode: "author",
  withVariables: true,
  countsEditable: false,
  expressionFor: () => undefined,
  formState: { variables: [], netParameters: [], places: {} },
  dispatch: () => {},
  synthesisContext: { netParameters: [], places: [], types: [] },
  selection: "none",
  sessionId: "",
  errorFor: () => undefined,
  uriFor: () => "",
  labelFor: () => "",
  placeTotal: () => ({ resolved: true, total: 0 }),
  tokenPreview: () => ({ available: false, reason: "No form." }),
  highlight: EMPTY_AD_HOC_HIGHLIGHT,
  referencedVariableNames: new Set(),
  setFocusedValue: () => {},
  formatExpression: () => Promise.resolve(null),
  dense: false,
  placesCollapsed: false,
  missingRequiredPlaceIds: new Set(),
  overlayKeyDown: { capture: () => {}, bubble: () => {} },
});
