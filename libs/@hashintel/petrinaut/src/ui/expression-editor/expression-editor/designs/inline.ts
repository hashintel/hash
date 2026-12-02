/**
 * Prototype A of the field: text that wraps between arguments only. A line
 * ends after a comma or an operator of a long call, never inside a chip or a
 * short call, and a frame that takes two lines is closed on each.
 */
import { Decoration, EditorView, WidgetType } from "@codemirror/view";

import { functionNamed, type ExpressionNode } from "@hashintel/petrinaut-core";

import { analysisField } from "../state";
import { nodeGroupColors, plainNodeColors } from "../theme";
import { columnsField, extraWidth, measuredColumns } from "./measure";
import { placeholders } from "./placeholders";
import { refined } from "./refined";
import { callAt, headOf, structure } from "./structure";

import type { FieldDesign } from "../design";
import type { EditorState, Extension, Range } from "@codemirror/state";

type Span = { from: number; to: number };

/** How many calls deep a frame still gets lower than the one around it. */
const deepestFrame = 2;

/**
 * One frame around a call, from its name to its closing parenthesis. It is
 * one box, so a line break inside it gives each line a closed piece of it.
 */
const framesWithin = (within?: (state: EditorState) => Span) =>
  EditorView.decorations.compute([analysisField, "selection"], (state) => {
    const { tree, overTokens } = state.field(analysisField);
    const active = callAt(state);
    const shown = within?.(state);
    const marks: Range<Decoration>[] = [];
    const visit = (node: ExpressionNode, depth: number): void => {
      switch (node.kind) {
        case "call": {
          const group = overTokens.includes(node.calleeSpan.from)
            ? "tokens"
            : (functionNamed(node.callee)?.group ?? "unknown");
          const from = headOf(node);
          // A call that reaches past what is shown has no frame to close.
          const framed = !shown || (from >= shown.from && node.to <= shown.to);
          marks.push(
            ...(framed
              ? [
                  Decoration.mark({
                    class: "cm-expression-frame",
                    attributes: {
                      "data-group": group,
                      "data-depth": String(Math.min(depth, deepestFrame)),
                      ...(node === active ? { "data-active": "true" } : {}),
                    },
                  }).range(from, node.to),
                ]
              : []),
            Decoration.mark({ class: "cm-expression-frame-name" }).range(
              from,
              node.argsFrom,
            ),
          );
          if (node.closed) {
            marks.push(
              Decoration.mark({ class: "cm-expression-frame-name" }).range(
                node.to - 1,
                node.to,
              ),
            );
          }
          // A method stands beside the list it is called on, not around it.
          const [receiver, ...written] = node.args;
          if (node.method && receiver) {
            visit(receiver, depth);
          }
          for (const argument of node.method ? written : node.args) {
            visit(argument, depth + 1);
          }
          break;
        }
        case "unary":
          visit(node.operand, depth);
          break;
        case "binary":
          visit(node.left, depth);
          visit(node.right, depth);
          break;
        case "group":
          visit(node.inner, depth);
          break;
        case "access":
          visit(node.target, depth);
          break;
        case "let":
          visit(node.value, depth);
          visit(node.body, depth);
          break;
        case "number":
        case "boolean":
        case "reference":
        case "path":
        case "missing":
          break;
      }
    };
    if (tree) {
      visit(tree, 0);
    }
    // A mark that starts where another does is the outer one if it ends later.
    marks.sort((left, right) => left.from - right.from || right.to - left.to);
    return Decoration.set(marks);
  });

/**
 * What a line that a call or an operation has to itself starts with, in
 * characters: the step in of a wrapped line and the frames around it. One
 * that fits in the rest of the line is held on one line, and a longer one
 * may take two.
 */
const lineStart = 5;

const breakMark = Decoration.mark({ class: "cm-expression-break" });

/** A place a line may end where the text has no space: after an opening parenthesis. */
class BreakWidget extends WidgetType {
  override eq(): boolean {
    return true;
  }

  override toDOM(): HTMLElement {
    const dom = document.createElement("span");
    dom.className = "cm-expression-break";
    // A space of no width.
    dom.textContent = "\u200B";
    return dom;
  }
}

const openingBreak = Decoration.widget({ widget: new BreakWidget(), side: -1 });

/**
 * Where a line may end, in a call or an operation too long to hold on one
 * line: after the opening parenthesis and after each comma of the call, and
 * after the operator of the operation. Every other space holds the text
 * around it on one line.
 */
const breaks = EditorView.decorations.compute(
  [analysisField, columnsField],
  (state) => {
    const { tree } = state.field(analysisField);
    const room = state.field(columnsField) - lineStart;
    const marks: Range<Decoration>[] = [];
    const breakBefore = (position: number) => {
      if (state.sliceDoc(position - 1, position) === " ") {
        marks.push(breakMark.range(position - 1, position));
      }
    };
    const visit = (node: ExpressionNode): void => {
      const long = node.to - node.from + extraWidth(node) > room;
      switch (node.kind) {
        case "call":
          if (long) {
            if (node.to > node.argsFrom + (node.closed ? 1 : 0)) {
              marks.push(openingBreak.range(node.argsFrom));
            }
            for (const comma of node.separators) {
              breakBefore(comma + 2);
            }
          }
          node.args.forEach(visit);
          break;
        case "binary":
          if (long) {
            breakBefore(node.right.from);
          }
          visit(node.left);
          visit(node.right);
          break;
        case "unary":
          visit(node.operand);
          break;
        case "group":
          visit(node.inner);
          break;
        case "access":
          visit(node.target);
          break;
        case "let":
          visit(node.value);
          visit(node.body);
          break;
        case "number":
        case "boolean":
        case "reference":
        case "path":
        case "missing":
          break;
      }
    };
    if (tree) {
      visit(tree);
    }
    return Decoration.set(marks, true);
  },
);

const inlineTheme = EditorView.theme({
  // A line holds together everywhere but at its breaks, and what it wraps
  // to starts a step in.
  "&.cm-design-inline .cm-line": {
    whiteSpace: "pre",
    paddingLeft: "20px",
    textIndent: "-20px",
  },
  ".cm-expression-break": { whiteSpace: "pre-wrap" },
  ".cm-expression-slots": { textIndent: "0" },
  ".cm-expression-frame": {
    "--frame-inset": "6px",
    ...plainNodeColors,
    padding: "var(--frame-inset) 6px",
    margin: "0 1px",
    borderRadius: "7px",
    backgroundColor: "var(--node-tint)",
    boxShadow: "inset 0 0 0 1px var(--node-line)",
    // Each line a frame takes gets its own ends.
    WebkitBoxDecorationBreak: "clone",
    boxDecorationBreak: "clone",
  },
  '.cm-expression-frame[data-depth="1"]': { "--frame-inset": "4px" },
  '.cm-expression-frame[data-depth="2"]': { "--frame-inset": "2.5px" },
  ...nodeGroupColors(".cm-expression-frame"),
  // The call the caret is in.
  ".cm-expression-frame[data-active]": {
    boxShadow:
      "inset 0 0 0 1px color-mix(in oklab, var(--node-ink) 55%, transparent)",
  },
  ".cm-expression-frame-name": {
    color: "var(--node-ink)",
    fontWeight: "500",
  },
});

/**
 * A frame around each call, one box from its name to its closing
 * parenthesis. With `within`, only the calls that are whole inside the
 * stretch it answers are framed.
 */
export const callFrames = (
  within?: (state: EditorState) => Span,
): Extension => [framesWithin(within), inlineTheme];

export const inlineDesign: FieldDesign = {
  extensions: [
    measuredColumns,
    // Ahead of the frames, so that its marks are the inner ones: a break
    // around a piece of a frame would cut the frame in three.
    breaks,
    callFrames(),
    placeholders,
    structure,
    refined,
    EditorView.lineWrapping,
    EditorView.editorAttributes.of({ class: "cm-design-inline" }),
  ],
  formatted: (view) => view.state.field(analysisField).formatted,
};
