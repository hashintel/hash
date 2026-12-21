/**
 * @layerRoot ui.adhoc-form
 * @role The inline Initial State + Parameters form: the one scenario form, compiling to a generated scenario or persisting as a saved one
 *
 * The ad-hoc scenario form: define Initial State + Parameters inline and let
 * the caller compile them through `synthesizeAdHocScenario` (plain runs) or
 * `synthesizeAdHocOptimization` (optimization), or save them as a scenario
 * (`initialState.type: "adhoc"`). The generated scenario is never persisted;
 * this component only edits `AdHocScenarioState`.
 *
 * It is the one scenario form, with three consumers. Quick Simulation
 * renders it with `selection` "none"; experiment creation renders it with
 * "optimize" when the in-browser optimizer can drive the sweep and "sweep"
 * otherwise — either word grows an interval toggle (Min and Max) on every
 * numeric value slot, and each selection becomes a swept parameter of the
 * experiment; scenario creation and editing render it with "expose", which
 * offers a "Scenario Parameter" toggle on each top-level Variable — the
 * saved scenario exposes those Variables as its tunable parameters.
 * Simulation Settings and the experiment drawer also reuse it with
 * `mode="run"` to show a saved scenario for a run.
 *
 * The form runs its own ad-hoc LSP session, so every expression is
 * type-checked live: open editors are Monaco documents with inline markers,
 * and closed slots underline in red carrying the first synthesis error or
 * LSP diagnostic as their tooltip.
 *
 * The whole form is keyboard-editable: every table is an arrow-key grid with
 * a phantom trailing row, grids and collapsible section/place headers chain
 * into one vertical walk (a vertical `FocusStack` from the worksheet
 * layer), and
 * Cmd/Ctrl+Z / Shift+Cmd/Ctrl+Z walk a form-level undo history (open text
 * fields keep their own). Focusing a value highlights the rows it reads and
 * the cells that read it (`dependency-highlight`).
 */

import { use, useEffect, useRef, useState } from "react";

import {
  Button,
  Icon,
  type ItemOrGroup,
  Menu,
  type MenuItem,
} from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";
import {
  adHocPlaceStateFor,
  adHocSlotKey,
  createAdHocPlaceTotalResolver,
  createAdHocTokenPreviewer,
  createAdHocTargetLabeler,
  getAdHocDocumentUri,
  synthesizeAdHocOptimization,
} from "@hashintel/petrinaut-core";

import { LanguageClientContext } from "../../../react/lsp/context";
import { EditorContext } from "../../../react/state/editor-context";
import { FocusControls } from "../../worksheet/focus-controls";
import { FocusStack } from "../../worksheet/focus-stack";
import { useFocusClearance } from "../../worksheet/use-focus-clearance";
import { useFocusHeader } from "../../worksheet/use-focus-member";
import { Section, SectionList } from "../section";
import {
  computeAdHocHighlight,
  referencedScenarioVariableNames,
} from "./dependency-highlight";
import { AdHocFormContext } from "./form-context";
import { ParameterRows } from "./parameter-rows";
import { ColouredPlaceBlock, UncolouredPlaceBlock } from "./place-block";
import { ScenarioParameterRows } from "./scenario-parameter-rows";
import { useAdHocLspSession } from "./use-ad-hoc-lsp-session";
import { useAdHocFormHistory } from "./use-form-history";
import { ValueSourcesBoundary } from "./value-source/value-sources";
import { VariableRows } from "./variable-rows";

export { FormSectionHeader } from "./form-section-header";

import type { AdHocFocusTarget } from "./dependency-highlight";
import type {
  AdHocFormMode,
  AdHocFormSelection,
  AdHocFormServices,
} from "./form-context";
import type {
  AdHocScenarioState,
  AdHocSlot,
  AdHocSynthesisContext,
  AdHocValueTarget,
  Place,
} from "@hashintel/petrinaut-core";

// The CSS twin of useFocusClearance (which carries the shared 25px
// constant): scrolls the browser performs itself to reveal a focused
// trigger respect scroll-margin, parking it clear of the hosts' faded
// scroll-area edges.
const focusClearanceStyle = css({
  "& :is(button, input, select, textarea)": {
    scrollMargin: "[25px]",
  },
});

const placesListStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "1",
});

// The places as one table: one frame, a hairline between places, each a
// row that expands in place. A place's own card frame gives way to it.
const placesTableStyle = css({
  display: "flex",
  flexDirection: "column",
  borderWidth: "[1px]",
  borderStyle: "solid",
  borderColor: "neutral.bd.subtle",
  borderRadius: "md",
  backgroundColor: "neutral.s00",
  overflow: "hidden",
  "& > [data-place-id]": {
    borderWidth: "[0]",
    borderRadius: "[0]",
  },
  "& > [data-place-id]:not(:last-child)": {
    borderBottomWidth: "[1px]",
    borderBottomStyle: "solid",
    borderBottomColor: "neutral.bd.subtle",
  },
});

const placesVisibilityStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "1",
  marginLeft: "1",
  flexShrink: "0",
  whiteSpace: "nowrap",
});

// The hint shown while places are being picked from the canvas.
const pickingHintStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "1.5",
  fontSize: "xs",
  color: "blue.s100",
  backgroundColor: "blue.s10",
  borderRadius: "sm",
  paddingX: "2",
  paddingY: "1.5",
  marginBottom: "1",
});

/** Whether a place's authored state holds anything a run would use. */
export const placeHasContent = (
  placeState: ReturnType<typeof adHocPlaceStateFor>,
): boolean =>
  placeState.kind === "coloured"
    ? placeState.rows.length > 0 || placeState.variables.length > 0
    : placeState.count.expression.trim() !== "" &&
      placeState.count.expression.trim() !== "0";

const NO_PLACE_IDS: ReadonlySet<string> = new Set();

export interface AdHocScenarioFormProps {
  state: AdHocScenarioState;
  onChange: (state: AdHocScenarioState) => void;
  context: AdHocSynthesisContext;
  /** What selecting a value means; "none" hides the toggles. */
  selection: AdHocFormSelection;
  /**
   * "author" (default) is the full editor. "run" shows a saved scenario
   * for a run: only the exposed top-level Variables (the scenario's
   * parameters) accept value edits, auxiliary Variables are hidden, and
   * everything else is read-only yet keyboard-navigable and selectable.
   */
  mode?: AdHocFormMode;
  /** See {@link AdHocFormServices.countsEditable}; default false. */
  countsEditable?: boolean;
  /**
   * Whether the host shows a Variables section (default). A host without
   * one, such as the quick-simulation panel, has nowhere for a Variable to
   * live, so the Parameters rows drop their "Variable" tick boxes.
   */
  variables?: boolean;
  expressionFor?: (target: AdHocValueTarget) => string | undefined;
  /**
   * The top-level Variables something in the scenario reads; the rest are
   * flagged. Defaults to a scan of `state`. A run-mode host passes the
   * saved scenario's set, since its render state holds only the Variables.
   */
  referencedVariableNames?: ReadonlySet<string>;
  /**
   * Custom arrangement: the host receives each group — already wired to the
   * form's contexts — and lays them out itself (e.g. Simulation Settings
   * places Variables + Parameters and Initial state in separate panel
   * columns). The groups render without section chrome; the Parameters
   * group is `null` when the context carries no net parameters. The
   * host's own chrome may render inside too — the wrapper only carries the
   * form's keyboard handling. Wrap each visual column of the layout in a
   * `FormLayoutColumn`: vertical arrows chain the column's groups, and
   * horizontal moves at a table's side cross into the neighbouring column.
   */
  renderLayout?: (groups: {
    variables: React.ReactNode;
    parameters: React.ReactNode;
    /** The "Reset all" control for the Parameters heading; null when nothing is overridden. */
    parametersAction: React.ReactNode;
    places: React.ReactNode;
    placesVisibilityControl: React.ReactNode;
  }) => React.ReactNode;
  /** Classname for the form's root element (the keyboard-handling div). */
  className?: string;
  /**
   * Externally-owned LSP session id, so the host can address this form's
   * diagnostics (a drawer footer summing errors); generated when omitted.
   */
  sessionId?: string;
  /** Whether coloured place cards start collapsed; defaults to true under `renderLayout`. */
  placesCollapsed?: boolean;
  /** Required places to flag as missing initial values. */
  missingRequiredPlaceIds?: ReadonlySet<string>;
}

/**
 * One keyboard column of a custom layout: hosts wrap each visual column of
 * their `renderLayout` output in one. Vertical arrows chain the column's
 * groups top to bottom, and a horizontal move at a table's side crosses
 * into the neighbouring column, entering at its remembered position. A
 * FocusStack renders display:contents, so the host's layout is untouched.
 */
export const FormLayoutColumn: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => <FocusStack axis="vertical">{children}</FocusStack>;

/**
 * A Section that participates in the form's keyboard walk: its collapse
 * trigger is a navigation stop, Left collapses, Right expands.
 */
const NavigableSection: React.FC<{
  title: string;
  tooltip: string;
  children: React.ReactNode;
  titleAction?: React.ReactNode;
}> = ({ title, tooltip, children, titleAction }) => {
  const [open, setOpen] = useState(true);
  const header = useFocusHeader({
    collapse: open ? () => setOpen(false) : undefined,
    expand: open ? undefined : () => setOpen(true),
  });
  return (
    <Section
      stacked
      title={title}
      tooltip={tooltip}
      collapsible
      unmountOnCollapse
      open={open}
      onOpenChange={setOpen}
      triggerRef={header.attach}
      onTriggerKeyDown={header.onHeaderKeyDown}
      titleAction={titleAction}
    >
      {children}
    </Section>
  );
};

export const AdHocScenarioForm: React.FC<AdHocScenarioFormProps> = ({
  state,
  onChange,
  context,
  selection,
  mode = "author",
  countsEditable = false,
  variables: withVariables = true,
  expressionFor = () => undefined,
  referencedVariableNames,
  renderLayout,
  className,
  sessionId: externalSessionId,
  placesCollapsed,
  missingRequiredPlaceIds = NO_PLACE_IDS,
}) => {
  const sessionId = useAdHocLspSession(state, externalSessionId);
  // Places listed under Initial state beyond the ones the net requires or
  // the state already fills: added one by one, all at once, or by selecting
  // them on the canvas while `pickingFromCanvas` is on.
  const [addedPlaceIds, setAddedPlaceIds] = useState<ReadonlySet<string>>(
    () => new Set(),
  );
  const [pickingFromCanvas, setPickingFromCanvas] = useState(false);
  const placesListRef = useRef<HTMLDivElement>(null);
  const {
    selection: editorSelection,
    navigateTo,
    globalMode,
    editViewMode,
    clearSelection,
    setInitialStatePicking,
  } = use(EditorContext);
  const { diagnosticsByUri, requestFormatExpression } = use(
    LanguageClientContext,
  );
  // Every edit below is an action dispatched through the history: the pure
  // reducer in petrinaut-core computes the next state, and Cmd/Ctrl+Z
  // anywhere in the form (open text fields excepted — those own their own
  // undo) moves a cursor over the recorded snapshots.
  const { dispatch, handleKeyDown } = useAdHocFormHistory(
    state,
    context,
    onChange,
    // Run mode shows a saved scenario: the host owns the computed
    // parameters and marking and recomputes them from the values edited
    // here, so those arrivals are not separate undo steps.
    mode === "run",
  );

  // Escape pressed while focus is inside the form never reaches the host:
  // the drawers/dialogs the form embeds in close on Escape via a document
  // capture listener (Zag's dismissable), so a cell-focused Escape after
  // closing an editor would close the whole drawer. The listener sits on
  // `window` capture — above document — and swallows Escape when the event
  // originates inside the form. Inner editors and menus portal outside the
  // form root, so their own Escape handling is untouched.
  const rootRef = useRef<HTMLDivElement | null>(null);
  const clearance = useFocusClearance();
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const root = rootRef.current;
      if (
        event.key !== "Escape" ||
        !root ||
        !(event.target instanceof Element) ||
        !root.contains(event.target)
      ) {
        return;
      }
      // An open Ark select (the type column) dismisses itself through the
      // Zag layer stack, which already spares the host drawer. Scoped to
      // select triggers: plain expanded disclosures (place headers, section
      // headers) are NOT layers — letting their Escape through would reach
      // the host.
      if (
        event.target.closest(
          '[data-scope="select"][data-part="trigger"][aria-expanded="true"]',
        )
      ) {
        return;
      }
      event.preventDefault();
      // Not stopImmediatePropagation: in-form editors (the name cell) and
      // the value-editor overlay listen on window capture too — registered
      // after this one, they still see the event and peel their own layer.
      event.stopPropagation();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);

  // The focused value drives the dependency highlight: the rows it reads,
  // and — for a Variable or Parameter — the cells that read it.
  const [focusedValue, setFocusedValue] = useState<AdHocFocusTarget | null>(
    null,
  );
  const highlight = computeAdHocHighlight(state, context, focusedValue);

  // A synthesis dry-run per change surfaces the rules the type system cannot
  // (bounds resolution, name collisions, optimize legality) at their slots.
  // Optimize toggles are included even for plain consumers so a stale kept
  // selection never hides an error it would cause later.
  const synthesisErrors = new Map<string, string>();
  const synthesized = synthesizeAdHocOptimization(state, context);
  if (!synthesized.ok) {
    for (const error of synthesized.errors) {
      const key = adHocSlotKey(error.slot);
      if (!synthesisErrors.has(key)) {
        synthesisErrors.set(key, error.message);
      }
    }
  }

  // Delete/Backspace acts inside the form (clear a cell, delete a row) and
  // must never bubble to the app, where it would hit the canvas's
  // delete-selection shortcut. Shared with the portaled value-editor slab,
  // which sits outside the root and would otherwise leak both this and the
  // undo capture.
  const stopDeleteKeys = (event: React.KeyboardEvent) => {
    if (event.key === "Delete" || event.key === "Backspace") {
      event.stopPropagation();
    }
  };

  // Both index the state once for the whole render: the slots beneath ask
  // for one label each and every place block asks for its total, and doing
  // that work per slot made a render quadratic in the net's size.
  const labelFor = createAdHocTargetLabeler(state, context);
  const placeTotal = createAdHocPlaceTotalResolver(state, context);
  const tokenPreview = createAdHocTokenPreviewer(state, context);

  const services: AdHocFormServices = {
    formState: state,
    dispatch,
    synthesisContext: context,
    selection,
    sessionId,
    uriFor: (slot: AdHocSlot) =>
      getAdHocDocumentUri(sessionId, adHocSlotKey(slot)),
    labelFor,
    placeTotal,
    tokenPreview,
    errorFor: (slot: AdHocSlot) => {
      const key = adHocSlotKey(slot);
      const synthesisError = synthesisErrors.get(key);
      if (synthesisError) {
        return synthesisError;
      }
      const diagnostics = diagnosticsByUri.get(
        getAdHocDocumentUri(sessionId, key),
      );
      return diagnostics?.[0]?.message;
    },
    highlight,
    referencedVariableNames:
      referencedVariableNames ?? referencedScenarioVariableNames(state),
    setFocusedValue,
    formatExpression: requestFormatExpression,
    mode,
    withVariables,
    countsEditable,
    expressionFor,
    dense: renderLayout !== undefined,
    placesCollapsed: placesCollapsed ?? renderLayout !== undefined,
    missingRequiredPlaceIds,
    overlayKeyDown: { capture: handleKeyDown, bubble: stopDeleteKeys },
  };

  const parameterRows =
    context.netParameters.length > 0 ? (
      <ParameterRows entries={state.netParameters} />
    ) : null;

  // Authoring offers to drop every override at once; run mode shows a saved
  // scenario's computed parameters, which have nothing to reset.
  const resetParametersControl =
    mode === "author" && state.netParameters.length > 0 ? (
      <FocusControls axis="horizontal">
        <Button
          size="xxs"
          variant="subtle"
          tone="neutral"
          onClick={() => dispatch({ type: "resetNetParameters" })}
        >
          Reset all
        </Button>
      </FocusControls>
    ) : null;

  // Run mode lists the scenario's parameters (the exposed Variables, value
  // edits only); authoring gets the full Variables editor.
  const variableRows =
    mode === "run" ? (
      <ScenarioParameterRows variables={state.variables} />
    ) : (
      <VariableRows
        scopeLabel="Top-level variables"
        placeId={null}
        variables={state.variables}
      />
    );

  // A place is listed when the net requires its initial values, when the
  // authored state already holds something for it, or when it was added
  // here. The first two cannot be removed from the list: a hidden place
  // with tokens would still shape the run.
  const lockedPlaceIds = new Set(
    context.places
      .filter(
        (place) =>
          place.showAsInitialState ||
          placeHasContent(adHocPlaceStateFor(state, context, place.id)),
      )
      .map((place) => place.id),
  );
  const isPlaceVisible = (placeId: string) =>
    lockedPlaceIds.has(placeId) || addedPlaceIds.has(placeId);
  // The places the net requires or fills come first, in the net's order;
  // the ones added by hand follow in the order they were added, so a newly
  // added place always lands at the end of the list.
  const visiblePlaces = [
    ...context.places.filter((place) => lockedPlaceIds.has(place.id)),
    ...[...addedPlaceIds]
      .filter((placeId) => !lockedPlaceIds.has(placeId))
      .map((placeId) => context.places.find((place) => place.id === placeId))
      .filter((place) => place !== undefined),
  ];
  const hiddenPlaces = context.places.filter(
    (place) => !isPlaceVisible(place.id),
  );
  // Picking from the canvas: a click on a place toggles it on the list (a
  // required place stays), then the selection is cleared so the next click
  // on the same place registers again and nothing opens for it.
  // Each selection is handled once, during render like the rest of the
  // derived state; the clearing is an effect because it writes editor state.
  const clickedPlaceIds = pickingFromCanvas
    ? [...editorSelection.values()]
        .filter((item) => item.type === "place")
        .map((item) => item.id)
    : [];
  const [handledSelection, setHandledSelection] = useState(editorSelection);
  // Counts the canvas picks that added a place, so the list can scroll to
  // the end once the new place is on it.
  const [pickedAdditions, setPickedAdditions] = useState(0);
  if (pickingFromCanvas && editorSelection !== handledSelection) {
    setHandledSelection(editorSelection);
    if (clickedPlaceIds.length > 0) {
      const added = clickedPlaceIds.some(
        (placeId) =>
          !lockedPlaceIds.has(placeId) && !addedPlaceIds.has(placeId),
      );
      if (added) {
        setPickedAdditions((count) => count + 1);
      }
      setAddedPlaceIds((current) => {
        const next = new Set(current);
        for (const placeId of clickedPlaceIds) {
          if (lockedPlaceIds.has(placeId)) {
            continue;
          }
          if (next.has(placeId)) {
            next.delete(placeId);
          } else {
            next.add(placeId);
          }
        }
        return next;
      });
    }
  }
  // A place picked on the canvas lands at the end of the list; scroll there
  // so the user sees it arrive.
  useEffect(() => {
    if (pickedAdditions === 0) {
      return;
    }
    const blocks = placesListRef.current?.querySelectorAll("[data-place-id]");
    blocks?.[blocks.length - 1]?.scrollIntoView({
      block: "end",
      behavior: "smooth",
    });
  }, [pickedAdditions]);
  const clickedPlaceKey = clickedPlaceIds.join("\n");
  useEffect(() => {
    if (pickingFromCanvas && clickedPlaceKey !== "") {
      clearSelection();
    }
  }, [pickingFromCanvas, clickedPlaceKey, clearSelection]);
  // The canvas marks the listed places while picking, and stops when the
  // picking ends or the form goes away.
  const visiblePlaceKey = visiblePlaces.map((place) => place.id).join("\n");
  useEffect(() => {
    if (!pickingFromCanvas) {
      return;
    }
    setInitialStatePicking(
      new Set(visiblePlaceKey === "" ? [] : visiblePlaceKey.split("\n")),
    );
    return () => setInitialStatePicking(null);
  }, [pickingFromCanvas, visiblePlaceKey, setInitialStatePicking]);
  const startPickingFromCanvas = () => {
    setPickingFromCanvas(true);
    // A place selected before picking started is not a pick.
    clearSelection();
    // Bring the list into view so the picked places are seen arriving.
    placesListRef.current?.scrollIntoView({
      block: "nearest",
      behavior: "smooth",
    });
    // The canvas has to be on screen to pick from: a form hosted in a
    // Simulate drawer moves next to the canvas, drawer and all.
    if (globalMode !== "edit" || editViewMode !== "canvas") {
      navigateTo({ globalMode: "edit", editViewMode: "canvas" });
    }
  };
  const stopPickingFromCanvas = () => {
    setPickingFromCanvas(false);
    clearSelection();
  };
  // Takes a place off the list. Its tokens go with it in author mode; a
  // read-only list only ever lists places without tokens beyond the
  // required ones, so there is nothing to clear.
  const removePlace = (placeId: string) => {
    setAddedPlaceIds((current) => {
      const next = new Set(current);
      next.delete(placeId);
      return next;
    });
    if (mode !== "run" && placeId in state.places) {
      onChange({
        ...state,
        places: Object.fromEntries(
          Object.entries(state.places).filter(([id]) => id !== placeId),
        ),
      });
    }
  };
  const removableFor = (place: Place) =>
    place.showAsInitialState || (mode === "run" && lockedPlaceIds.has(place.id))
      ? undefined
      : () => removePlace(place.id);
  const placeMenuItems: ItemOrGroup<MenuItem>[] = [
    {
      id: "all-places",
      text: "All places",
      selected: hiddenPlaces.length === 0,
      selectedStyle: "checkbox",
      keepOpenOnSelect: true,
      // Ticked: every place is listed. Unticking keeps only the locked ones.
      onClick: () =>
        setAddedPlaceIds(
          hiddenPlaces.length === 0
            ? new Set()
            : new Set(context.places.map((place) => place.id)),
        ),
    },
    {
      id: "select-on-canvas",
      text: "Select on canvas",
      icon: "cursor",
      description: "Click places on the canvas to add them",
      onClick: startPickingFromCanvas,
    },
    {
      id: "places",
      label: "Places",
      items: context.places.map(
        (place): MenuItem => ({
          id: place.id,
          text: place.name,
          selected: isPlaceVisible(place.id),
          selectedStyle: "checkbox",
          keepOpenOnSelect: true,
          disabled: lockedPlaceIds.has(place.id),
          description: place.showAsInitialState
            ? "Requires initial values"
            : lockedPlaceIds.has(place.id)
              ? "Has tokens"
              : undefined,
          onClick: () =>
            setAddedPlaceIds((current) => {
              const next = new Set(current);
              if (next.has(place.id)) {
                next.delete(place.id);
              } else {
                next.add(place.id);
              }
              return next;
            }),
        }),
      ),
    },
  ];
  // Places the menu can tick or untick. When the net locks every place
  // (all required or filled), the menu has nothing to offer and goes away.
  const hasOptionalPlaces = context.places.some(
    (place) => !lockedPlaceIds.has(place.id),
  );
  const placesVisibilityControl =
    hasOptionalPlaces || pickingFromCanvas ? (
      <FocusControls axis="horizontal">
        <div className={placesVisibilityStyle}>
          {pickingFromCanvas ? (
            <Button size="xxs" variant="solid" onClick={stopPickingFromCanvas}>
              Done selecting
            </Button>
          ) : null}
          {hasOptionalPlaces ? (
            <Menu
              items={placeMenuItems}
              position="bottom-end"
              trigger={
                <Button
                  size="xxs"
                  variant="subtle"
                  tone="neutral"
                  aria-label="Add places"
                  prefix={<Icon name="plus" size="xxs" />}
                >
                  Add places
                </Button>
              }
            />
          ) : null}
        </div>
      </FocusControls>
    ) : null;
  const placesList = (
    <div ref={placesListRef} className={placesListStyle}>
      {pickingFromCanvas ? (
        <p className={pickingHintStyle} role="status">
          <Icon name="cursor" size="xs" />
          Click places on the canvas to add them to the initial state.
        </p>
      ) : null}
      {visiblePlaces.length === 0 ? (
        <p
          className={css({
            fontSize: "xs",
            color: "neutral.s90",
            paddingY: "2",
          })}
        >
          {hiddenPlaces.length > 0
            ? "No place requires initial values. Use “Add places” to define the initial state of a place."
            : "No places defined."}
        </p>
      ) : null}
      {visiblePlaces.length === 0 ? null : (
        <div className={placesTableStyle} data-places-table>
          {visiblePlaces.map((place) => {
            const placeState = adHocPlaceStateFor(state, context, place.id);
            const colour = place.colorId
              ? context.types.find((type) => type.id === place.colorId)
              : undefined;

            if (placeState.kind === "coloured" && colour) {
              return (
                <ColouredPlaceBlock
                  key={place.id}
                  place={place}
                  colour={colour}
                  state={placeState}
                  onRemove={removableFor(place)}
                />
              );
            }
            if (placeState.kind === "uncoloured") {
              return (
                <UncolouredPlaceBlock
                  key={place.id}
                  place={place}
                  state={placeState}
                  onRemove={removableFor(place)}
                />
              );
            }
            return null;
          })}
        </div>
      )}
    </div>
  );

  return (
    <ValueSourcesBoundary>
      <AdHocFormContext value={services}>
        {/* Undo/redo listens in the capture phase, so it sees keys before any
          cell handler; open text fields and Monaco pass through untouched. */}
        {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- the group handles undo and redo for the controls inside it. */}
        <div
          ref={rootRef}
          className={cx(focusClearanceStyle, className)}
          role="group"
          aria-label="Ad-hoc scenario definition"
          onKeyDownCapture={handleKeyDown}
          onPointerDownCapture={clearance.onPointerDownCapture}
          onFocusCapture={clearance.onFocusCapture}
          onKeyDown={stopDeleteKeys}
        >
          {renderLayout ? (
            <FocusStack axis="horizontal">
              {renderLayout({
                variables: variableRows,
                parameters: parameterRows,
                parametersAction: resetParametersControl,
                places: placesList,
                placesVisibilityControl,
              })}
            </FocusStack>
          ) : (
            <FocusStack axis="vertical">
              <SectionList stacked>
                <NavigableSection
                  title="Variables"
                  tooltip="Named values written scenario.<name> in every expression below. They stand in for scenario parameters."
                >
                  {variableRows}
                </NavigableSection>

                {parameterRows ? (
                  <NavigableSection
                    title="Parameters"
                    tooltip="Override a net parameter's value for this run. Empty keeps its default. Overrides may read the Variables above."
                    titleAction={resetParametersControl}
                  >
                    {parameterRows}
                  </NavigableSection>
                ) : null}

                <NavigableSection
                  title="Initial state"
                  tooltip="Token counts and values per place. Every value is an expression."
                  titleAction={placesVisibilityControl}
                >
                  {placesList}
                </NavigableSection>
              </SectionList>
            </FocusStack>
          )}
        </div>
      </AdHocFormContext>
    </ValueSourcesBoundary>
  );
};
