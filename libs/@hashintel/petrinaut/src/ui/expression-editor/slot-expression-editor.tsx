import { useId, useRef, useState } from "react";

import { css } from "@hashintel/ds-helpers/css";
import {
  analyzeExpression,
  type ExpressionDiagnostic,
  type ExpressionDialect,
  type ExpressionModel,
  type ExpressionNode,
  type ExpressionTarget,
} from "@hashintel/petrinaut-core";

import {
  errorDelay,
  resultOf,
  useSettled,
  type ExpressionRun,
} from "./expression-editor/result";
import { ResultRow } from "./expression-editor/result-row";
import {
  emptyHistory,
  recorded,
  stepped,
  type Moment,
} from "./slot-expression-editor/history";
import { NodeView } from "./slot-expression-editor/node-view";
import {
  addArgumentAfter,
  addOperator,
  holesOf,
  nodeAt,
  openHole,
  parentsOf,
  partsOf,
  removeNode,
  writtenAt,
  type Hole,
  type Span,
} from "./slot-expression-editor/operations";
import {
  SlotInput,
  type SlotSession,
} from "./slot-expression-editor/slot-input";
import { SlotTreeContext } from "./slot-expression-editor/tree-context";

const fieldStyle = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  columnGap: "[5px]",
  rowGap: "[4px]",
  minHeight: "[44px]",
  paddingX: "[8px]",
  paddingY: "[8px]",
  borderRadius: "[8px]",
  borderWidth: "[1px]",
  borderColor: "neutral.a40",
  backgroundColor: "neutral.s00",
  fontFamily: "[var(--expression-font, var(--fonts-body))]",
  fontSize: "[13px]",
  lineHeight: "[20px]",
  fontVariantNumeric: "tabular-nums",
  fontVariantLigatures: "none",
  color: "neutral.s120",
  cursor: "default",
  userSelect: "none",
  _focusVisible: {
    outline: "[1px solid var(--colors-neutral-s80, #bbbbbb)]",
    outlineOffset: "[-1px]",
  },
});

const emptyStyle = css({ color: "neutral.s70", cursor: "text" });

/** A slot being written, with the moment it was opened from: what giving it up goes back to. */
type Writing = SlotSession & { origin: Moment };

/** The keys that write an operator after the selected node. */
const operatorKeys = ["+", "-", "*", "/", "^", "<", ">", "="];

/** The keys that open the selected node with what they type: what a value can start with. */
const opensASlot = /^[\w."(!]$/u;

/** The nodes the arrows step through: those with no node in them, in the order of the text. */
const leavesOf = (tree: ExpressionNode): ExpressionNode[] => {
  const parts = partsOf(tree);
  return parts.length === 0 ? [tree] : parts.flatMap(leavesOf);
};

/**
 * Prototype C of the field: the expression drawn as its tree, edited a node
 * at a time. The arrows move between nodes, a key or Enter opens the
 * selected one as a small text field with the completion of the whole
 * field, and an operator key or a comma adds a place to fill. The text is
 * still the value: every edit of the tree is an edit of the text.
 */
export const SlotExpressionEditor: React.FC<{
  value: string;
  onChange: (text: string) => void;
  /** The names the expression may use, each with the value it has now. */
  model: ExpressionModel;
  target: ExpressionTarget;
  dialect?: ExpressionDialect;
  /** What the model's values are, as the result row words it. */
  valueContext: string;
  /** A run to judge a constraint on. */
  run?: ExpressionRun;
  label: string;
}> = ({
  value,
  onChange,
  model,
  target,
  dialect = "formula",
  valueContext,
  run,
  label,
}) => {
  const fieldRef = useRef<HTMLDivElement>(null);
  const [selectedSpan, setSelectedSpan] = useState<Span | null>(null);
  const [session, setSession] = useState<Writing | null>(null);
  const [history, setHistory] = useState(emptyHistory);
  const [focused, setFocused] = useState(false);
  const settledText = useSettled(value, errorDelay);
  const rowId = useId();

  // While a slot is written the tree around it is the one it was opened in:
  // what is typed in the slot does not move the rest.
  const shownText = session?.text ?? value;
  const analysis = analyzeExpression(shownText, model, target, dialect);
  const { tree } = analysis;
  const holes = holesOf(analysis);
  const selected =
    tree && selectedSpan && !session ? nodeAt(tree, selectedSpan) : null;
  const settled = !focused || settledText === value;
  // Where the slot being written is drawn. A slot the tree has no place for
  // is drawn after it, so that it can always be finished or given up.
  const writing = session ? writtenAt(analysis, shownText, session) : null;

  const now: Moment = { text: value, selected: selectedSpan };

  /** Changes the text in one step, which undo takes back. */
  const change = (text: string, selection: Span | null) => {
    setHistory(recorded(history, now));
    onChange(text);
    setSelectedSpan(selection);
  };

  /** Goes one edit back, or one forward again. */
  const step = (back: boolean) => {
    const moved = stepped(history, now, back);
    if (moved) {
      setHistory(moved.history);
      onChange(moved.moment.text);
      setSelectedSpan(moved.moment.selected);
    }
  };

  /**
   * Opens a stretch of a text to be written. `origin` is the moment before
   * the edit that made the stretch, which is where giving it up and undo go
   * back to.
   */
  const open = (
    text: string,
    span: Span,
    typed: string | null = null,
    origin = now,
  ) => {
    if (text !== value) {
      onChange(text);
    }
    setSession({ text, ...span, typed, origin });
  };

  const fill = (text: string, hole: Hole, origin = now) => {
    const edit = openHole(text, hole);
    open(edit.text, edit.focus, null, origin);
  };

  /** Ends the writing of a slot, and goes on to the next place to fill where the keys asked for it. */
  const close = (slot: Span, text: string, advance: boolean) => {
    // A slot that was written is one step to undo, however much was typed in it.
    const origin = session?.origin;
    if (origin && origin.text !== text) {
      setHistory(recorded(history, origin));
    }
    const next = advance
      ? holesOf(analyzeExpression(text, model, target, dialect)).find(
          (hole) => hole.at >= slot.from,
        )
      : undefined;
    if (next) {
      fill(text, next, { text, selected: slot });
      return;
    }
    setSession(null);
    setSelectedSpan(slot);
    fieldRef.current?.focus();
  };

  const cancel = () => {
    if (session) {
      onChange(session.origin.text);
      setSelectedSpan(session.origin.selected);
    }
    setSession(null);
    fieldRef.current?.focus();
  };

  const applyFix = (diagnostic: ExpressionDiagnostic) => {
    if (diagnostic.fix) {
      change(
        value.slice(0, diagnostic.from) +
          diagnostic.fix.replacement +
          value.slice(diagnostic.to),
        null,
      );
    }
  };

  const onKeyDown = (event: React.KeyboardEvent) => {
    // A key the slot being written took is not one for the tree.
    if (event.defaultPrevented) {
      return;
    }
    const { key } = event;
    const command = event.metaKey || event.ctrlKey;
    const undoes = command && !event.altKey && key.toLowerCase() === "z";
    const redoes = command && !event.altKey && key.toLowerCase() === "y";
    if (undoes || redoes) {
      event.preventDefault();
      // A slot being written undoes what was typed in it itself.
      if (!session) {
        step(undoes && !event.shiftKey);
      }
      return;
    }
    if (session || command || event.altKey) {
      return;
    }
    if (!tree) {
      if (key === "Enter" || opensASlot.test(key)) {
        event.preventDefault();
        open("", { from: 0, to: 0 }, key === "Enter" ? null : key);
      }
      return;
    }
    const leaves = leavesOf(tree);
    const select = (node: ExpressionNode | undefined) => {
      if (node) {
        event.preventDefault();
        setSelectedSpan({ from: node.from, to: node.to });
      }
    };
    if (key === "ArrowRight") {
      select(
        selected
          ? leaves.find((leaf) => leaf.from >= selected.to && leaf !== selected)
          : leaves[0],
      );
    } else if (key === "ArrowLeft") {
      select(
        selected
          ? leaves.findLast(
              (leaf) => leaf.to <= selected.from && leaf !== selected,
            )
          : leaves.at(-1),
      );
    } else if (key === "ArrowUp" && selected) {
      select(parentsOf(tree).get(selected));
    } else if (key === "ArrowDown" && selected) {
      select(partsOf(selected)[0]);
    } else if (key === "Escape") {
      setSelectedSpan(null);
    } else if (!selected) {
      return;
    } else if (key === "Enter" || key === "F2") {
      event.preventDefault();
      open(value, selected);
    } else if (key === "Backspace" || key === "Delete") {
      event.preventDefault();
      const edit = removeNode(value, tree, selected);
      change(edit.text, edit.focus);
    } else if (key === "," && parentsOf(tree).get(selected)?.kind === "call") {
      event.preventDefault();
      const edit = addArgumentAfter(value, selected);
      open(edit.text, edit.focus);
    } else if (operatorKeys.includes(key) && selected.kind !== "missing") {
      event.preventDefault();
      const edit = addOperator(value, selected, key);
      open(edit.text, edit.focus);
    } else if (opensASlot.test(key)) {
      event.preventDefault();
      open(value, selected, key);
    }
  };

  const editor = session ? (
    <SlotInput
      key={`${session.from}:${session.to}:${session.text}`}
      session={session}
      context={{ model, target, dialect }}
      label={label}
      describedBy={rowId}
      onChange={onChange}
      onDone={close}
      onCancel={cancel}
    />
  ) : null;

  return (
    <div>
      {/* The field is one stop of the keyboard: the arrows move inside it. */}
      {/* A prototype: the roles of the tree and of its nodes are still to be set. */}
      {/* oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions */}
      <div
        ref={fieldRef}
        className={fieldStyle}
        role="group"
        aria-label={label}
        aria-describedby={rowId}
        // oxlint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={0}
        onKeyDown={onKeyDown}
        onFocus={() => setFocused(true)}
        onBlur={() => setFocused(false)}
        onClick={() => {
          if (!tree && !session) {
            open("", { from: 0, to: 0 });
          } else {
            setSelectedSpan(null);
          }
        }}
      >
        <SlotTreeContext
          value={{
            text: shownText,
            analysis,
            holes,
            errors: settled
              ? analysis.diagnostics.filter(
                  (diagnostic) =>
                    diagnostic.severity === "error" &&
                    diagnostic.to > diagnostic.from,
                )
              : [],
            selected,
            editing: writing,
            editor,
            onSelect: (node) =>
              setSelectedSpan({ from: node.from, to: node.to }),
            onEdit: (node) => open(shownText, node),
            onFill: (hole) => fill(shownText, hole),
          }}
        >
          {tree ? <NodeView node={tree} /> : null}
        </SlotTreeContext>
        {writing ? null : editor}
        {tree || session ? null : (
          <span className={emptyStyle}>
            {target.kind === "metric"
              ? "Click or type to write a value"
              : "Click or type to write a condition"}
          </span>
        )}
      </div>
      <ResultRow
        id={rowId}
        result={resultOf({
          text: value,
          model,
          target,
          dialect,
          valueContext,
          run,
          errorsShown: settled,
          typingAt: null,
          focused,
        })}
        onFix={applyFix}
      />
    </div>
  );
};
