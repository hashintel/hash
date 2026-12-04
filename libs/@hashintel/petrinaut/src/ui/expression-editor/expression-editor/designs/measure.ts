/**
 * How much text fits on a line of the field, in characters, and how much a
 * node takes beyond its characters where it is drawn with chips and frames.
 */
import { StateEffect, StateField, type Extension } from "@codemirror/state";
import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view";

import { walkExpression, type ExpressionNode } from "@hashintel/petrinaut-core";

/** What a node takes on its line beyond its characters, in characters: chips and frames. */
export const extraWidth = (node: ExpressionNode): number => {
  let extra = 0;
  walkExpression(node, (part) => {
    if (part.kind === "reference") {
      extra += 4;
    } else if (part.kind === "path" || part.kind === "access") {
      extra += 2;
    } else if (part.kind === "call") {
      extra += 2.5;
    }
  });
  return extra;
};

/** How many characters a line of the field holds at the width it has. */
export const columnsOf = (view: EditorView): number => {
  const { paddingLeft, paddingRight } = getComputedStyle(view.contentDOM);
  const room =
    view.scrollDOM.clientWidth -
    Number.parseFloat(paddingLeft) -
    Number.parseFloat(paddingRight);
  // Capitals and digits are wider than the letters the width is measured on.
  return Math.floor(room / (view.defaultCharacterWidth * 1.08));
};

const setColumns = StateEffect.define<number>();

/** How many characters a line of the field holds, as last measured. */
export const columnsField = StateField.define<number>({
  create: () => Number.POSITIVE_INFINITY,
  update: (columns, transaction) =>
    transaction.effects.find((effect) => effect.is(setColumns))?.value ??
    columns,
});

const measureColumns = ViewPlugin.fromClass(
  class {
    private readonly view: EditorView;
    private readonly observer: ResizeObserver;

    constructor(view: EditorView) {
      this.view = view;
      this.observer = new ResizeObserver(() => this.measure());
      this.observer.observe(view.dom);
    }

    update(update: ViewUpdate): void {
      // A change of font changes how much fits without changing the width.
      if (update.geometryChanged) {
        this.measure();
      }
    }

    destroy(): void {
      this.observer.disconnect();
    }

    private measure(): void {
      const { view } = this;
      view.requestMeasure({
        key: this,
        read: () => columnsOf(view),
        write: (columns) => {
          if (columns !== view.state.field(columnsField)) {
            // A measure is no place to change the state from.
            queueMicrotask(() =>
              view.dispatch({ effects: setColumns.of(columns) }),
            );
          }
        },
      });
    }
  },
);

/** Keeps `columnsField` at what the field holds. */
export const measuredColumns: Extension = [columnsField, measureColumns];
