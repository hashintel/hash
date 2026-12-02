/**
 * The arguments a call still lacks, each drawn as a slot with the name of
 * its parameter: `EVENTUALLY(` shows `condition` before a letter of it is
 * typed. A slot is a drawing, not text: typing where it stands replaces it.
 */
import { Decoration, EditorView, WidgetType } from "@codemirror/view";

import {
  functionNamed,
  parameterAt,
  parametersOf,
  walkExpression,
  type ExpressionNode,
} from "@hashintel/petrinaut-core";

import { analysisField } from "../state";

import type { Extension, Range } from "@codemirror/state";

class SlotsWidget extends WidgetType {
  readonly names: readonly string[];
  /** Whether a comma is drawn before the first slot too. */
  readonly afterArgument: boolean;

  constructor(names: readonly string[], afterArgument: boolean) {
    super();
    this.names = names;
    this.afterArgument = afterArgument;
  }

  override eq(other: SlotsWidget): boolean {
    return (
      other.afterArgument === this.afterArgument &&
      other.names.join() === this.names.join()
    );
  }

  override toDOM(): HTMLElement {
    const dom = document.createElement("span");
    dom.className = "cm-expression-slots";
    dom.setAttribute("aria-hidden", "true");
    this.names.forEach((name, index) => {
      if (index > 0 || this.afterArgument) {
        dom.append(", ");
      }
      const slot = document.createElement("span");
      slot.className = "cm-expression-slot";
      slot.textContent = name;
      dom.append(slot);
    });
    return dom;
  }

  override ignoreEvent(): boolean {
    return false;
  }
}

const slots = EditorView.decorations.compute([analysisField], (state) => {
  const { tree, overTokens } = state.field(analysisField);
  const widgets: Range<Decoration>[] = [];
  if (!tree) {
    return Decoration.none;
  }
  const named = new Set<ExpressionNode>();
  const addSlots = (
    at: number,
    names: readonly string[],
    afterArgument = false,
  ) => {
    if (names.length > 0) {
      widgets.push(
        Decoration.widget({
          widget: new SlotsWidget(names, afterArgument),
          side: 1,
        }).range(at),
      );
    }
  };
  walkExpression(tree, (node) => {
    if (node.kind === "call") {
      const entry = functionNamed(node.callee);
      // A function of lists only is read as its form on a list before it has one.
      const onList =
        overTokens.includes(node.calleeSpan.from) ||
        (entry?.required.length === 0 && entry.overTokens !== undefined);
      node.args.forEach((argument, index) => {
        if (argument.kind === "missing") {
          named.add(argument);
          addSlots(argument.from, [
            (entry ? parameterAt(entry, index, onList) : undefined)?.name ??
              "value",
          ]);
        }
      });
      if (entry) {
        const { required } = parametersOf(entry, onList);
        addSlots(
          node.closed ? node.to - 1 : node.to,
          required.slice(node.args.length).map((parameter) => parameter.name),
          node.args.length > (node.method ? 1 : 0),
        );
      }
    } else if (node.kind === "missing" && !named.has(node)) {
      addSlots(node.from, ["value"]);
    }
  });
  return Decoration.set(widgets, true);
});

const slotTheme = EditorView.theme({
  ".cm-expression-slots": {
    color: "var(--colors-neutral-s80, #a1a1aa)",
    cursor: "text",
  },
  ".cm-expression-slot": {
    padding: "1px 6px",
    borderRadius: "5px",
    border: "1px dashed var(--colors-neutral-a60, rgba(0, 0, 0, 0.22))",
    fontSize: "12px",
    whiteSpace: "nowrap",
  },
});

/** A named slot for each argument a call still lacks. */
export const placeholders: Extension = [slots, slotTheme];
