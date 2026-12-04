/**
 * Prototype B of the field: the text is laid out by the formatter. A call
 * that does not fit the field takes a line per argument, a step in, and the
 * frame of a call is a box drawn behind its lines, not a stripe on the text.
 */
import { Transaction } from "@codemirror/state";
import {
  Decoration,
  EditorView,
  layer,
  ViewPlugin,
  type LayerMarker,
  type ViewUpdate,
} from "@codemirror/view";

import {
  functionNamed,
  layoutExpression,
  walkExpression,
  type ExpressionNode,
} from "@hashintel/petrinaut-core";

import { analysisField, contextField, setContext } from "../state";
import { nodeGroupColors, plainNodeColors } from "../theme";
import { columnsOf, extraWidth } from "./measure";
import { placeholders } from "./placeholders";
import { refined } from "./refined";
import { reformatChanges } from "./reformat";
import { callAt, headOf, structure } from "./structure";

import type { FieldDesign } from "../design";
import type { Range } from "@codemirror/state";

/** The room a box takes beside the name and the closing parenthesis of its call. */
const boxPadding = 7;

/** How far a box stays inside its line, by how many calls deep it is. */
const boxInsets = [1, 3, 4.5];

class BoxMarker implements LayerMarker {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
  readonly group: string;
  readonly active: boolean;

  constructor(
    box: { left: number; top: number; width: number; height: number },
    group: string,
    active: boolean,
  ) {
    this.left = box.left;
    this.top = box.top;
    this.width = box.width;
    this.height = box.height;
    this.group = group;
    this.active = active;
  }

  eq(other: BoxMarker): boolean {
    return (
      other.left === this.left &&
      other.top === this.top &&
      other.width === this.width &&
      other.height === this.height &&
      other.group === this.group &&
      other.active === this.active
    );
  }

  draw(): HTMLElement {
    const dom = document.createElement("div");
    dom.className = "cm-expression-box";
    this.place(dom);
    return dom;
  }

  update(dom: HTMLElement): boolean {
    this.place(dom);
    return true;
  }

  private place(dom: HTMLElement): void {
    Object.assign(dom.style, {
      left: `${this.left}px`,
      top: `${this.top}px`,
      width: `${this.width}px`,
      height: `${this.height}px`,
    });
    dom.setAttribute("data-group", this.group);
    dom.toggleAttribute("data-active", this.active);
  }
}

/**
 * A box for every call, measured from where its text is: around the call on
 * one line, and around all of its lines where it takes several, as wide as
 * the longest of them and the boxes in them.
 */
const boxesOf = (view: EditorView): BoxMarker[] => {
  const { tree, overTokens } = view.state.field(analysisField);
  if (!tree) {
    return [];
  }
  const active = callAt(view.state);
  const scroller = view.scrollDOM.getBoundingClientRect();
  const origin = {
    left: scroller.left - view.scrollDOM.scrollLeft,
    top: scroller.top - view.scrollDOM.scrollTop,
  };
  const boxes: BoxMarker[] = [];
  /** Draws the boxes of a node and answers how far right they reach. */
  const visit = (node: ExpressionNode, depth: number): number => {
    switch (node.kind) {
      case "call": {
        const [receiver, ...written] = node.args;
        const { doc } = view.state;
        const several =
          doc.lineAt(headOf(node)).number !== doc.lineAt(node.to).number;
        // A method that takes several lines is a box around the list it is
        // called on too: the box of a call is one rectangle.
        const from = several ? node.from : headOf(node);
        let inside = Math.max(
          Number.NEGATIVE_INFINITY,
          ...(node.method ? written : node.args).map((argument) =>
            visit(argument, depth + 1),
          ),
        );
        if (node.method && receiver) {
          const reach = visit(receiver, several ? depth + 1 : depth);
          inside = several ? Math.max(inside, reach) : inside;
        }
        const start = view.coordsAtPos(from, 1);
        const end = view.coordsAtPos(node.to, -1);
        if (!start || !end) {
          return inside;
        }
        const first = view.lineBlockAt(from);
        const last = view.lineBlockAt(node.to);
        let left = start.left;
        let right = end.right;
        if (several) {
          right = Math.max(right, inside - boxPadding + origin.left);
          for (let at = first.from; at <= last.from;) {
            const line = view.lineBlockAt(at);
            right = Math.max(
              right,
              view.coordsAtPos(line.to, -1)?.right ?? right,
            );
            at = line.to + 1;
          }
          if (node.closed) {
            left = Math.min(
              left,
              view.coordsAtPos(node.to - 1, 1)?.left ?? left,
            );
          }
        }
        const inset = boxInsets[Math.min(depth, boxInsets.length - 1)]!;
        const edge = left - boxPadding - origin.left;
        const top = view.documentTop + first.top + inset - origin.top;
        const reach = right + boxPadding - origin.left;
        boxes.push(
          new BoxMarker(
            {
              left: edge,
              top,
              width: reach - edge,
              height: last.bottom - first.top - 2 * inset,
            },
            overTokens.includes(node.calleeSpan.from)
              ? "tokens"
              : (functionNamed(node.callee)?.group ?? "unknown"),
            node === active,
          ),
        );
        return reach + boxPadding;
      }
      case "unary":
        return visit(node.operand, depth);
      case "binary":
        return Math.max(visit(node.left, depth), visit(node.right, depth));
      case "group":
        return visit(node.inner, depth);
      case "access":
        return visit(node.target, depth);
      case "let":
        return Math.max(visit(node.value, depth), visit(node.body, depth));
      case "number":
      case "boolean":
      case "reference":
      case "path":
      case "missing":
        return Number.NEGATIVE_INFINITY;
    }
  };
  visit(tree, 0);
  // A box is drawn over the boxes it is in.
  return boxes.toReversed();
};

const boxes = layer({
  above: false,
  class: "cm-expression-boxes",
  markers: boxesOf,
  update: (update: ViewUpdate) =>
    update.docChanged ||
    update.selectionSet ||
    update.geometryChanged ||
    update.viewportChanged ||
    update.transactions.some((transaction) =>
      transaction.effects.some((effect) => effect.is(setContext)),
    ),
});

/**
 * The room the box of a call takes on the line: before its name and after
 * its closing parenthesis. The name and the parentheses are in its ink.
 */
const boxEnds = EditorView.decorations.compute([analysisField], (state) => {
  const { tree, overTokens } = state.field(analysisField);
  const marks: Range<Decoration>[] = [];
  if (tree) {
    walkExpression(tree, (node) => {
      if (node.kind !== "call") {
        return;
      }
      const attributes = {
        "data-group": overTokens.includes(node.calleeSpan.from)
          ? "tokens"
          : (functionNamed(node.callee)?.group ?? "unknown"),
      };
      marks.push(
        Decoration.mark({
          class: "cm-expression-box-end cm-expression-box-head",
          attributes,
        }).range(headOf(node), node.argsFrom),
      );
      if (node.closed) {
        // A parenthesis that starts its line stands under the name it closes.
        const line = state.doc.lineAt(node.to);
        const alone = state.sliceDoc(line.from, node.to - 1).trim() === "";
        marks.push(
          Decoration.mark({
            class: `cm-expression-box-end cm-expression-box-tail${alone ? " cm-expression-box-tail-alone" : ""}`,
            attributes,
          }).range(node.to - 1, node.to),
        );
      }
    });
  }
  return Decoration.set(marks, true);
});

const indentMark = Decoration.mark({ class: "cm-expression-indent" });

/** The spaces a line starts with, each drawn as wide as the next. */
const indents = EditorView.decorations.compute(["doc"], (state) => {
  const marks: Range<Decoration>[] = [];
  for (let number = 1; number <= state.doc.lines; number += 1) {
    const line = state.doc.line(number);
    const spaces = line.text.length - line.text.trimStart().length;
    if (spaces > 0) {
      marks.push(indentMark.range(line.from, line.from + spaces));
    }
  }
  return Decoration.set(marks);
});

/** The text laid out for the width the field has, or null where it does not parse. */
const laidOut = (view: EditorView): string | null => {
  const { tree, formatted } = view.state.field(analysisField);
  if (!tree || formatted === null) {
    return null;
  }
  return layoutExpression(
    tree,
    view.state.field(contextField).dialect,
    columnsOf(view),
    extraWidth,
  );
};

/**
 * Lays the text out again when it stops fitting. While it is typed that is
 * when a line runs past the field. A field that is not being typed in is
 * laid out for its width whenever that changes, so a wider field takes its
 * lines back.
 */
const relayout = ViewPlugin.fromClass(
  class {
    private readonly view: EditorView;
    private readonly observer: ResizeObserver;
    private width: number | undefined;

    constructor(view: EditorView) {
      this.view = view;
      // The height of the field follows its text: only its width asks for
      // another layout.
      this.observer = new ResizeObserver(([entry]) => {
        const width = entry?.contentRect.width;
        if (width !== this.width) {
          this.width = width;
          this.check();
        }
      });
      this.observer.observe(view.dom);
    }

    update(update: ViewUpdate): void {
      if (
        update.docChanged &&
        update.transactions.some((transaction) =>
          transaction.isUserEvent("input"),
        )
      ) {
        this.check();
      }
    }

    destroy(): void {
      this.observer.disconnect();
    }

    private check(): void {
      const { view } = this;
      view.requestMeasure({
        key: this,
        read: () => view.scrollDOM.scrollWidth > view.scrollDOM.clientWidth + 1,
        write: (overflows) => {
          if (view.state.readOnly || (view.hasFocus && !overflows)) {
            return;
          }
          // A measure is no place to change the text from.
          queueMicrotask(() => {
            const text = view.state.doc.toString();
            const written = laidOut(view);
            if (written === null || written === text) {
              return;
            }
            view.dispatch({
              changes: reformatChanges(
                text,
                view.state.field(analysisField),
                written,
                view.state.field(contextField),
              ),
              // The layout is not a step to undo: undo and redo go through
              // it to what was typed.
              annotations: Transaction.addToHistory.of(false),
              userEvent: "format",
            });
          });
        },
      });
    }
  },
);

const blockTheme = EditorView.theme({
  "&.cm-design-block .cm-scroller": { overflowX: "auto" },
  // Behind the text, as the selection CodeMirror draws is.
  ".cm-expression-boxes": { zIndex: "-1" },
  ".cm-expression-box": {
    ...plainNodeColors,
    borderRadius: "7px",
    backgroundColor: "var(--node-tint)",
    boxShadow: "inset 0 0 0 1px var(--node-line)",
  },
  ...nodeGroupColors(".cm-expression-box"),
  ".cm-expression-box[data-active]": {
    boxShadow:
      "inset 0 0 0 1px color-mix(in oklab, var(--node-ink) 55%, transparent)",
  },
  ".cm-expression-box-end": {
    ...plainNodeColors,
    color: "var(--node-ink)",
    fontWeight: "500",
  },
  ...nodeGroupColors(".cm-expression-box-end"),
  ".cm-expression-box-head": { paddingLeft: `${boxPadding}px` },
  ".cm-expression-box-tail": { paddingRight: `${boxPadding}px` },
  ".cm-expression-box-tail-alone": { paddingLeft: `${boxPadding}px` },
  // A step in is as wide in any font: two spaces of the code font.
  ".cm-expression-indent": {
    fontFamily: "var(--fonts-mono, 'JetBrains Mono Variable', monospace)",
  },
});

export const blockDesign: FieldDesign = {
  extensions: [
    boxes,
    boxEnds,
    indents,
    relayout,
    placeholders,
    structure,
    refined,
    EditorView.editorAttributes.of({ class: "cm-design-block" }),
    blockTheme,
  ],
  formatted: laidOut,
};
