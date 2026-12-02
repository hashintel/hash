/**
 * Editing by the node while the text stays text: growing the selection a
 * node at a time, stepping from one argument to the next, and taking a call
 * as one thing.
 */
import {
  EditorSelection,
  Prec,
  StateEffect,
  StateField,
  type EditorState,
  type Extension,
} from "@codemirror/state";
import { EditorView, keymap, type Command } from "@codemirror/view";

import {
  walkExpression,
  type CallNode,
  type ExpressionNode,
} from "@hashintel/petrinaut-core";

import { analysisField } from "../state";

type Span = { from: number; to: number };

/** Where the frame of a call starts: at its name, or at the dot of a method. */
export const headOf = (call: CallNode): number =>
  call.method ? call.method.dot : call.calleeSpan.from;

/** The call the caret is in, innermost: in its name, its arguments or its parentheses. */
export const callAt = (state: EditorState): CallNode | null => {
  const { tree } = state.field(analysisField);
  const { head } = state.selection.main;
  let found: CallNode | null = null;
  if (tree) {
    walkExpression(tree, (node) => {
      if (node.kind === "call" && head >= headOf(node) && head <= node.to) {
        // A call inside another is visited after it: the last one found wins.
        found = node;
      }
    });
  }
  return found;
};

/** What the selection can grow to: every node, and every call from its name on. */
const spansOf = (tree: ExpressionNode): Span[] => {
  const spans: Span[] = [];
  walkExpression(tree, (node) => {
    spans.push({ from: node.from, to: node.to });
    if (node.kind === "call" && node.method) {
      spans.push({ from: node.method.dot, to: node.to });
    }
  });
  return spans;
};

const setGrownFrom = StateEffect.define<readonly Span[]>();

/** The selections the current one grew from, the last one first to come back to. */
const grownFromField = StateField.define<readonly Span[]>({
  create: () => [],
  update: (grownFrom, transaction) => {
    const set = transaction.effects.find((effect) => effect.is(setGrownFrom));
    if (set) {
      return set.value;
    }
    return transaction.docChanged || transaction.selection ? [] : grownFrom;
  },
});

/** Selects the smallest node that holds the selection and more. */
const growSelection: Command = (view) => {
  const { tree } = view.state.field(analysisField);
  const { from, to } = view.state.selection.main;
  const whole = { from: 0, to: view.state.doc.length };
  const around = [...(tree ? spansOf(tree) : []), whole]
    .filter(
      (span) =>
        span.from <= from && span.to >= to && span.to - span.from > to - from,
    )
    .toSorted(
      (left, right) => left.to - left.from - (right.to - right.from),
    )[0];
  if (!around) {
    return false;
  }
  view.dispatch({
    selection: EditorSelection.range(around.from, around.to),
    effects: setGrownFrom.of([
      ...view.state.field(grownFromField),
      { from, to },
    ]),
    userEvent: "select",
  });
  return true;
};

/** Goes back to the selection the current one grew from. */
const shrinkSelection: Command = (view) => {
  const grownFrom = view.state.field(grownFromField);
  const last = grownFrom.at(-1);
  if (!last) {
    return false;
  }
  view.dispatch({
    selection: EditorSelection.range(last.from, last.to),
    effects: setGrownFrom.of(grownFrom.slice(0, -1)),
    userEvent: "select",
  });
  return true;
};

/**
 * Where Tab stops: every argument of every call and every place a value is
 * missing, in the order of the text, a call before what is in it.
 */
const stopsOf = (tree: ExpressionNode): Span[] => {
  const stops = new Map<string, Span>();
  const add = ({ from, to }: Span) => stops.set(`${from}:${to}`, { from, to });
  walkExpression(tree, (node) => {
    if (node.kind === "call") {
      (node.method ? node.args.slice(1) : node.args).forEach(add);
    } else if (node.kind === "missing") {
      add(node);
    }
  });
  return [...stops.values()].toSorted(
    (left, right) => left.from - right.from || right.to - left.to,
  );
};

const step =
  (forward: boolean): Command =>
  (view) => {
    const { tree } = view.state.field(analysisField);
    if (!tree) {
      return false;
    }
    const { from, to, empty } = view.state.selection.main;
    const stops = stopsOf(tree);
    const length = to - from;
    const next = forward
      ? stops.find(
          (stop) =>
            stop.from > from ||
            (stop.from === from &&
              (empty ? stop.to > stop.from : stop.to - stop.from < length)),
        )
      : stops.findLast(
          (stop) =>
            stop.from < from ||
            (!empty && stop.from === from && stop.to - stop.from > length),
        );
    if (!next) {
      // Past the last argument the key does what it does on the page.
      return false;
    }
    view.dispatch({
      selection: EditorSelection.range(next.from, next.to),
      scrollIntoView: true,
      userEvent: "select",
    });
    return true;
  };

/**
 * Backspace on a parenthesis of a call with arguments selects the call: one
 * more removes it whole. A call that loses one parenthesis is no call.
 */
const takeCall: Command = (view) => {
  const { tree } = view.state.field(analysisField);
  const { head, empty } = view.state.selection.main;
  if (!tree || !empty) {
    return false;
  }
  let taken: CallNode | null = null;
  walkExpression(tree, (node) => {
    if (
      node.kind === "call" &&
      node.closed &&
      node.to - 1 > node.argsFrom &&
      (head === node.to || head === node.argsFrom)
    ) {
      taken = node;
    }
  });
  const call = taken as CallNode | null;
  if (!call) {
    return false;
  }
  view.dispatch({
    selection: EditorSelection.range(headOf(call), call.to),
    userEvent: "select",
  });
  return true;
};

/** A double click on the name of a function selects its call. */
const selectCallOnName = EditorView.domEventHandlers({
  dblclick: (event, view) => {
    const { tree } = view.state.field(analysisField);
    const at = view.posAtCoords({ x: event.clientX, y: event.clientY });
    if (!tree || at === null) {
      return false;
    }
    let named: CallNode | null = null;
    walkExpression(tree, (node) => {
      if (
        node.kind === "call" &&
        at >= node.calleeSpan.from &&
        at <= node.calleeSpan.to
      ) {
        named = node;
      }
    });
    const call = named as CallNode | null;
    if (!call) {
      return false;
    }
    event.preventDefault();
    view.dispatch({
      selection: EditorSelection.range(headOf(call), call.to),
      userEvent: "select",
    });
    return true;
  },
});

/** The keys and the click that edit by the node. */
export const structure: Extension = [
  grownFromField,
  selectCallOnName,
  // Ahead of the keys of the field: Alt with an arrow moves a line there.
  Prec.high(
    keymap.of([
      { key: "Alt-ArrowUp", run: growSelection },
      { key: "Alt-ArrowDown", run: shrinkSelection },
      { key: "Tab", run: step(true), shift: step(false) },
      { key: "Backspace", run: takeCall },
    ]),
  ),
];
