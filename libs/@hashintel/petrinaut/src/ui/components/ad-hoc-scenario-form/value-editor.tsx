/**
 * The editor every value slot opens, in place: the trigger is the cell, and
 * opening replaces it with a Monaco single-line editor at exactly the cell's
 * position, framed like a focused design-system input and nothing more. An
 * interval (Sweep or Optimise) is never set from here: the row that owns the
 * slot carries the tick box and the min/max inputs, and a slot that holds an
 * interval shows its bounds as text.
 *
 * A closed slot still shows its problems: the trigger underlines in red and
 * carries the first synthesis error or LSP diagnostic as its tooltip.
 */

import { Portal } from "@ark-ui/react/portal";
import {
  use,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";

import {
  PortalContainerContext,
  usePortalContainerRef,
} from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";
import {
  adHocNeutralExpression,
  adHocSlotKey,
} from "@hashintel/petrinaut-core";

import { CodeEditor } from "../../monaco/code-editor";
import { useSelectFirstActivation } from "../../worksheet/use-select-first";
import { sameAdHocFocusTarget } from "./dependency-highlight";
import { AdHocFormContext, adHocSelectionApplies } from "./form-context";
import {
  cellButtonStyle,
  cellErrorUnderlineStyle,
  dependencyHighlightStyle,
} from "./spreadsheet/form-table";
import { stepAdHocValue } from "./step-value";
import { ComputedExpression } from "./value-editor/computed-expression";

import type {
  AdHocValue,
  AdHocValueTarget,
  ColorElementType,
} from "@hashintel/petrinaut-core";

// Fills the cell; the base look is the kit's shared cell button.
const triggerHeightStyle = css({
  height: "[100%]",
  minHeight: "[28px]",
});

const triggerTextStyle = css({
  overflow: "hidden",
  whiteSpace: "nowrap",
  textOverflow: "ellipsis",
});

const optimizedTriggerStyle = css({
  backgroundColor: "purple.s10",
  color: "purple.s110",
  _hover: { backgroundColor: "purple.s20" },
});

const derivedTriggerStyle = css({
  opacity: "[0.55]",
});

const placeholderTriggerStyle = css({
  color: "neutral.s70",
});

/** Only one editor may be open; opening one announces itself to the rest. */
const OPEN_EVENT = "petrinaut-adhoc-editor-open";

// The open editor sits exactly over the cell. The overlay portals to the
// app-level container, so it must layer on the `popover` tier — the same
// layer the ds Popover uses — to paint above the bottom panel (`sticky` − 2)
// and the drawers (`modal`) the form is embedded in.
const overlayStyle = css({
  position: "fixed",
  zIndex: "popover",
  // A portal container is often a full-bleed layer that lets presses through
  // to the app beneath it (`pointer-events: none`), so a surface portaled
  // into one has to take its own presses back. Without this the editor is
  // click-through: the press lands on whatever sits under it — which the
  // dismiss handler then reads as a click outside and closes the editor.
  pointerEvents: "auto",
});

// The frame of a focused design-system input: white, rounded, a 1px ring in
// the form's accent, no bars above or below.
const overlayBodyStyle = css({
  position: "relative",
  zIndex: "[1]",
  backgroundColor: "neutral.s00",
  borderRadius: "md",
  boxShadow: "[0 0 0 1px rgb(var(--adhoc-accent-rgb, 37 99 235))]",
  display: "flex",
  overflow: "hidden",
});

const fieldErrorStyle = css({
  position: "absolute",
  top: "[100%]",
  right: "[0]",
  marginTop: "[3px]",
  maxWidth: "[100%]",
  fontSize: "[10px]",
  color: "red.s100",
  backgroundColor: "neutral.s00",
  paddingX: "1",
});

const expressionRowStyle = css({
  display: "flex",
  width: "[100%]",
});

export interface ValueEditorProps {
  value: AdHocValue;
  /**
   * The slot's location. Edits dispatch against it — `setExpression`,
   * `setDomainField`, `toggleSelection` — and its attribution label, LSP
   * document, and error lookup all derive from it. A derived cell passes its
   * column's target, so the shared value's problems surface on every cell it
   * supersedes.
   */
  target: AdHocValueTarget;
  /**
   * The slot's value domain — one fact, everything else derives from it:
   * numbers carry an interval toggle, booleans and text never do; booleans
   * step with Up/Down as true/false; ratios step by 0.1 within 0 and 1;
   * strings and UUIDs don't arrow-step. The default placeholder is the
   * domain's neutral value.
   */
  kind: ColorElementType | "count" | "ratio";
  /**
   * Rendered as derived: dimmed, chevron-prefixed, out of the tab order, and
   * editing is delegated to the shared column's own editor by the parent.
   */
  derived?: boolean;
  /**
   * The cell never opens an editor or accepts an edit — Delete and
   * type-to-overwrite included — but stays focusable, selectable, and part
   * of the keyboard walk (the form's run mode).
   */
  readOnly?: boolean;
  /** Extra classname for the trigger. */
  className?: string;
  /** Overrides the trigger content (defaults to the expression). */
  display?: React.ReactNode;
  /** Trigger placeholder when the expression is empty. */
  placeholder?: string;
  /**
   * Opens the editor when this becomes a fresh non-zero nonce (phantom-row
   * materialization, derived-cell click-through).
   */
  autoOpen?: number;
  onOpenDerived?: () => void;
  /** Registers the trigger for the owning table's keyboard navigation. */
  triggerRef?: (element: HTMLButtonElement | null) => void;
  /** Keyboard navigation hook; Enter/open behaviour stays internal. */
  onTriggerKeyDown?: (event: React.KeyboardEvent<HTMLButtonElement>) => void;
  /** Reports trigger focus to the owning table's keyboard navigation. */
  onTriggerFocus?: () => void;
}

/**
 * A single printable character, spreadsheet-style typing on a selected cell.
 * Space stays a keyboard "click" (button activation), and modified keys stay
 * shortcuts.
 */
const isOverwriteKey = (event: React.KeyboardEvent): boolean =>
  event.key.length === 1 &&
  event.key !== " " &&
  !event.metaKey &&
  !event.ctrlKey &&
  !event.altKey;

/** The minimum open-editor width; narrow cells grow to stay usable. */
const MIN_OVERLAY_WIDTH = 220;

export const ValueEditor: React.FC<ValueEditorProps> = ({
  value,
  target,
  kind,
  derived = false,
  readOnly = false,
  className,
  display,
  placeholder,
  autoOpen = 0,
  onOpenDerived,
  triggerRef,
  onTriggerKeyDown,
  onTriggerFocus,
}) => {
  const {
    errorFor,
    uriFor,
    labelFor,
    selection,
    highlight,
    setFocusedValue,
    formatExpression,
    dispatch,
    overlayKeyDown,
    expressionFor,
  } = use(AdHocFormContext);
  const triggerPlaceholder =
    placeholder ?? (kind === "count" ? "0" : adHocNeutralExpression(kind));
  const label = labelFor(target);
  const dependencyHighlighted = highlight.slotKeys.has(
    adHocSlotKey({ target, part: "expression" }),
  );
  const portalContainerRef = usePortalContainerRef();
  const editorId = useId();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const overlayRef = useRef<HTMLDivElement>(null);
  // The open Monaco instance, so Escape can dismiss its widgets without
  // closing the editor.
  const monacoRef = useRef<
    | Parameters<
        NonNullable<React.ComponentProps<typeof CodeEditor>["onMount"]>
      >[0]
    | null
  >(null);
  // The first click selects the cell, the second (or a double-click, or
  // Enter) edits — the form's shared activation grammar.
  const triggerActivation = useSelectFirstActivation();
  const [open, setOpenState] = useState(autoOpen > 0);

  // A slot under an interval (set from its row's tick box) shows its bounds
  // as text and does not open: the row's min/max inputs edit them.
  const optimized =
    adHocSelectionApplies(selection, kind) && value.optimize !== null;
  // Closing the slab commits the expression, and a valid one is re-printed
  // canonically (worker-side, from the lowered tree) — normalized spacing,
  // minimal parentheses, literals preserved. The nonce discards a response
  // that arrives after the editor reopened or after a newer commit.
  const formatNonceRef = useRef(0);
  const commitFormat = () => {
    if (optimized) {
      return;
    }
    const expression =
      monacoRef.current?.getModel()?.getValue() ?? value.expression;
    if (expression.trim() === "") {
      return;
    }
    formatNonceRef.current += 1;
    const nonce = formatNonceRef.current;
    void formatExpression(expression).then((formatted) => {
      if (
        nonce !== formatNonceRef.current ||
        formatted === null ||
        formatted === expression
      ) {
        return;
      }
      // Guarded: if the slot moved on meanwhile (an undo, another edit),
      // the reducer drops this re-print instead of clobbering that state.
      dispatch({
        type: "setExpression",
        target,
        expression: formatted,
        onlyIfExpression: expression,
      });
    });
  };
  // The overlay effect's close paths call through an effect event, so the
  // effect neither depends on nor re-subscribes over the commit closure.
  const commitFormatEvent = useEffectEvent(commitFormat);

  // Opening announces itself so any other open editor yields. The dispatch
  // lives in an effect, never in render: the listeners call other
  // components' setState, and this also covers an editor that mounts
  // already open (a materialized phantom row's cell).
  useEffect(() => {
    if (open) {
      // Reopening abandons any in-flight format from the previous close.
      formatNonceRef.current += 1;
      window.dispatchEvent(new CustomEvent(OPEN_EVENT, { detail: editorId }));
    }
  }, [open, editorId]);

  // ArrowUp/Down in the open editor step its value like a spinner: an empty
  // or bare-numeric-literal content steps ±1 (±10 with Shift, decimals
  // preserved); a boolean slot toggles to true (Up) / false (Down); string
  // and UUID slots leave the arrows to Monaco. Captured on the overlay so it
  // wins over Monaco, but only while the suggest widget is closed and the
  // editor itself (expression or bound) has focus — setValue routes through
  // the editor's onChange, so the right dispatch fires either way.
  const stepMode =
    kind === "boolean"
      ? "boolean"
      : kind === "ratio"
        ? "ratio"
        : kind === "string" || kind === "uuid"
          ? "none"
          : "number";
  const stepValueWithArrows = (event: React.KeyboardEvent) => {
    if (
      (event.key !== "ArrowUp" && event.key !== "ArrowDown") ||
      stepMode === "none"
    ) {
      return;
    }
    const editorInstance = monacoRef.current;
    const model = editorInstance?.getModel();
    if (!editorInstance || !model || !editorInstance.hasTextFocus()) {
      return;
    }
    if (overlayRef.current?.querySelector(".suggest-widget.visible")) {
      return;
    }
    const current = model.getValue();
    const next = stepAdHocValue(
      current,
      event.key === "ArrowUp",
      event.shiftKey,
      stepMode,
    );
    if (next === null || next === current) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    editorInstance.setValue(next);
    editorInstance.setPosition({ lineNumber: 1, column: next.length + 1 });
  };

  const [rect, setRect] = useState<{
    top: number;
    left: number;
    width: number;
    height: number;
  } | null>(null);

  // How the editor was opened decides where its caret lands: an activation
  // (Enter, a second click, an auto-open) selects the whole content so
  // typing replaces it; type-to-overwrite puts the caret after the typed
  // character so typing continues.
  const [mountSelection, setMountSelection] = useState<"all" | "end">("all");

  // Render-adjusted state: a fresh auto-open nonce opens the editor without
  // an effect (materialized phantom rows, derived-cell click-through).
  const [seenAutoOpen, setSeenAutoOpen] = useState(autoOpen);
  if (autoOpen !== seenAutoOpen) {
    setSeenAutoOpen(autoOpen);
    if (autoOpen > 0 && !readOnly && !optimized) {
      setMountSelection("all");
      setOpenState(true);
    }
  }

  const measure = () => {
    const element = buttonRef.current;
    if (!element) {
      return;
    }
    const bounds = element.getBoundingClientRect();
    setRect({
      top: bounds.top,
      left: bounds.left,
      width: bounds.width,
      height: bounds.height,
    });
  };

  useLayoutEffect(() => {
    if (open) {
      measure();
    }
  }, [open]);

  // While the editor is open, the trigger's blur skips clearing the focused
  // value (focus lives in the editor). When the editor closes without focus
  // returning to the trigger — an outside click that lands off the form —
  // the dependency highlight would stay stale: clear it, but only when it
  // is still this cell's (another editor may already have claimed it).
  const wasOpenRef = useRef(open);
  useEffect(() => {
    const wasOpen = wasOpenRef.current;
    wasOpenRef.current = open;
    if (wasOpen && !open && document.activeElement !== buttonRef.current) {
      setFocusedValue((current) =>
        current !== null && sameAdHocFocusTarget(current, target)
          ? null
          : current,
      );
    }
  }, [open, setFocusedValue, target]);

  // The overlay tracks the cell through scrolling and resizes, closes on any
  // pointer press outside itself, and yields when another editor opens.
  useEffect(() => {
    if (!open) {
      return;
    }
    const onAnotherEditorOpen = (event: Event) => {
      if ((event as CustomEvent<string>).detail !== editorId) {
        commitFormatEvent();
        setOpenState(false);
      }
    };
    window.addEventListener(OPEN_EVENT, onAnotherEditorOpen);
    const onScrollOrResize = () => measure();
    const onPointerDown = (event: PointerEvent) => {
      const overlay = overlayRef.current;
      if (overlay && event.target instanceof Node) {
        if (
          !overlay.contains(event.target) &&
          !buttonRef.current?.contains(event.target)
        ) {
          commitFormatEvent();
          setOpenState(false);
        }
      }
    };
    // Escape peels exactly one layer and never reaches the host: the form
    // may sit in a drawer/dialog whose own Escape handler listens at
    // document capture (Zag's dismissable), so this listener sits on
    // `window` capture — above document — and consumes the event before
    // the host can act on it.
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") {
        return;
      }
      const overlay = overlayRef.current;
      // Only an Escape from inside the editor (or its trigger cell) is the
      // editor's to consume — one aimed at another open layer (a gutter
      // menu) stays that layer's.
      if (
        !(event.target instanceof Node) ||
        !(
          overlay?.contains(event.target) ||
          buttonRef.current?.contains(event.target)
        )
      ) {
        return;
      }
      // An open Ark layer inside the editor is above it: its own dismissal
      // handles this Escape.
      if (
        overlay?.querySelector('[data-part="trigger"][aria-expanded="true"]')
      ) {
        return;
      }
      event.preventDefault();
      event.stopPropagation();
      // Innermost first: a visible Monaco widget (suggestions, signature
      // help) closes without leaving the expression editor. Falls through
      // when no editor instance is registered — Escape must never be
      // swallowed with no effect.
      if (
        monacoRef.current &&
        overlay?.querySelector(
          ".suggest-widget.visible, .parameter-hints-widget.visible",
        )
      ) {
        monacoRef.current.trigger("keyboard", "hideSuggestWidget", {});
        monacoRef.current.trigger("keyboard", "closeParameterHints", {});
        return;
      }
      commitFormatEvent();
      setOpenState(false);
      buttonRef.current?.focus();
    };
    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);
    document.addEventListener("pointerdown", onPointerDown, true);
    window.addEventListener("keydown", onKeyDown, true);
    // The fixed overlay tracks the cell, but a cell scrolled out of its
    // clipped container must not leave the slab floating detached over
    // unrelated UI — close when the trigger stops being visible.
    const trigger = buttonRef.current;
    const visibility =
      trigger && typeof IntersectionObserver !== "undefined"
        ? new IntersectionObserver(
            (entries) => {
              if (entries.some((entry) => !entry.isIntersecting)) {
                commitFormatEvent();
                setOpenState(false);
              }
            },
            { threshold: 0.05 },
          )
        : null;
    if (trigger && visibility) {
      visibility.observe(trigger);
    }
    return () => {
      window.removeEventListener(OPEN_EVENT, onAnotherEditorOpen);
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
      document.removeEventListener("pointerdown", onPointerDown, true);
      window.removeEventListener("keydown", onKeyDown, true);
      visibility?.disconnect();
    };
  }, [open, editorId]);

  const isEmpty = !display && !optimized && value.expression.trim() === "";
  const text =
    display ??
    (optimized
      ? `${value.optimize!.min} … ${value.optimize!.max}`
      : value.expression || triggerPlaceholder);

  const expressionSlot = { target, part: "expression" as const };
  const boundsError = optimized
    ? (errorFor({ target, part: "min" }) ??
      errorFor({ target, part: "max" }) ??
      errorFor({ target, part: "step" }))
    : undefined;
  // An optimized slot's kept value can fail too (a ratio outside 0..1
  // behind valid bounds); the trigger carries that after any bound error.
  const error = boundsError ?? errorFor(expressionSlot);
  const showTriggerError = error !== undefined && !open;

  const [focused, setFocused] = useState(false);
  // The expression a materialized value came from, when the host knows
  // one: shown read-only, and on an editable count copied from a scenario
  // so the user sees what they are about to move away from.
  const sourceExpression = expressionFor(target);
  const showSource = focused && sourceExpression && sourceExpression !== text;
  const sourceId = `${editorId}-source`;
  const trigger = (
    <button
      ref={(element) => {
        buttonRef.current = element;
        triggerRef?.(element);
      }}
      type="button"
      aria-label={label}
      aria-describedby={showSource ? sourceId : undefined}
      title={showTriggerError ? error : undefined}
      data-highlighted={dependencyHighlighted || undefined}
      className={cx(
        cellButtonStyle,
        triggerHeightStyle,
        optimized && optimizedTriggerStyle,
        derived && derivedTriggerStyle,
        isEmpty && placeholderTriggerStyle,
        showTriggerError && cellErrorUnderlineStyle,
        dependencyHighlighted && dependencyHighlightStyle,
        className,
      )}
      tabIndex={derived ? -1 : 0}
      onFocus={() => {
        setFocused(true);
        setFocusedValue(target);
        onTriggerFocus?.();
      }}
      onBlur={() => {
        setFocused(false);
        if (!open) {
          setFocusedValue(null);
        }
      }}
      onPointerDown={triggerActivation.onPointerDown}
      onClick={(event) => {
        if (derived) {
          onOpenDerived?.();
          return;
        }
        if (
          triggerActivation.shouldActivate(event) &&
          !readOnly &&
          !optimized
        ) {
          setMountSelection("all");
          setOpenState(true);
        }
      }}
      onKeyDown={(event) => {
        // Delete/Backspace clears the selected cell's value and never
        // reaches the app (a bubbled Delete would hit canvas shortcuts).
        if (event.key === "Delete" || event.key === "Backspace") {
          event.preventDefault();
          event.stopPropagation();
          if (!derived && !readOnly && !optimized && value.expression !== "") {
            dispatch({ type: "setExpression", target, expression: "" });
          }
          return;
        }
        // Typing on a selected cell overwrites it, spreadsheet-style: the
        // typed character replaces the value and the editor opens on it.
        if (!derived && !readOnly && !optimized && isOverwriteKey(event)) {
          event.preventDefault();
          event.stopPropagation();
          dispatch({
            type: "setExpression",
            target,
            expression: event.key,
          });
          setMountSelection("end");
          setOpenState(true);
          return;
        }
        onTriggerKeyDown?.(event);
      }}
    >
      <span className={triggerTextStyle}>{derived ? <>⌃ {text}</> : text}</span>
    </button>
  );
  return (
    <>
      {trigger}
      {showSource ? (
        <ComputedExpression
          id={sourceId}
          expression={sourceExpression}
          anchorRef={buttonRef}
        />
      ) : null}
      {open && rect ? (
        <Portal container={portalContainerRef}>
          <div
            ref={overlayRef}
            className={overlayStyle}
            role="presentation"
            data-adhoc-slab=""
            // The editor portals outside the form root, so the root's undo
            // capture and Delete/Backspace stop are re-attached here — keys
            // must reach form undo, never the host's canvas shortcuts.
            onKeyDownCapture={(event) => {
              overlayKeyDown.capture(event);
              stepValueWithArrows(event);
            }}
            onKeyDown={overlayKeyDown.bubble}
            style={{
              top: rect.top,
              left: rect.left,
              width: Math.max(rect.width, MIN_OVERLAY_WIDTH),
              minHeight: rect.height,
            }}
          >
            {/* A layer opened from inside the editor (Monaco's suggest
                widget) portals into the editor itself, not into the app
                container it would otherwise share as a sibling. As a
                descendant it inherits the editor's pointer events and the
                dismiss handler's containment test accepts a press on it. */}
            <PortalContainerContext value={overlayRef}>
              <div className={overlayBodyStyle}>
                <div className={expressionRowStyle}>
                  <CodeEditor
                    singleLine
                    frameless
                    language="typescript"
                    path={uriFor(expressionSlot) || undefined}
                    value={value.expression}
                    mountSelection={mountSelection}
                    placeholder={triggerPlaceholder}
                    onMount={(editorInstance) => {
                      monacoRef.current = editorInstance;
                      editorInstance.focus();
                    }}
                    onChange={(expression) =>
                      dispatch({
                        type: "setExpression",
                        target,
                        expression: expression ?? "",
                      })
                    }
                    onSubmit={() => {
                      commitFormat();
                      setOpenState(false);
                      buttonRef.current?.focus();
                    }}
                  />
                </div>
              </div>
              {error ? (
                <div className={fieldErrorStyle} role="alert">
                  {error}
                </div>
              ) : null}
            </PortalContainerContext>
          </div>
        </Portal>
      ) : null}
    </>
  );
};
