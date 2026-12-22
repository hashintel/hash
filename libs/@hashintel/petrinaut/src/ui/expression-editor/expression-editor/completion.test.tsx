/** @vitest-environment jsdom */
import { CompletionContext } from "@codemirror/autocomplete";
import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import {
  analyzeExpression,
  evaluateExpression,
  valuesOfModel,
  type ExpressionModel,
  type ExpressionTarget,
} from "@hashintel/petrinaut-core";

import { ExpressionEditor } from "../expression-editor";
import { completeNames } from "./completion";

const model: ExpressionModel = {
  places: [
    { name: "Queue", count: 3 },
    { name: "Idle desks", count: 2 },
  ],
  parameters: [
    { name: "FALSE", type: "boolean", value: true },
    { name: "arrival rate", type: "number", value: 2 },
  ],
  metrics: [
    { name: "Load", expression: "Queue * 2" },
    { name: "Handwritten", expression: null },
  ],
};

/** The editor of a field that holds `text`, with the caret at its end. */
const editorOf = (
  text: string,
  target: ExpressionTarget = { kind: "metric" },
): EditorView => {
  const { container } = render(
    <ExpressionEditor
      label="Expression"
      value={text}
      onChange={() => {}}
      model={model}
      target={target}
      valueContext="the initial marking"
    />,
  );
  const editor = container.querySelector<HTMLElement>(".cm-editor");
  const view = editor ? EditorView.findFromDOM(editor) : null;
  if (!view) {
    throw new Error("The field has no editor");
  }
  view.dispatch({ selection: { anchor: view.state.doc.length } });
  return view;
};

/**
 * Types a text at the caret one character at a time, as the keyboard does:
 * the handlers of the editor see each character before it is written.
 */
const type = (view: EditorView, text: string): void => {
  for (const character of text) {
    const { from, to } = view.state.selection.main;
    const insert = () =>
      view.state.update({
        ...view.state.replaceSelection(character),
        userEvent: "input.type",
      });
    const handled = view.state
      .facet(EditorView.inputHandler)
      .some((handler) => handler(view, from, to, character, insert));
    if (!handled) {
      view.dispatch(insert());
    }
  }
};

/**
 * Takes from the list at the caret the option with this label, and where two
 * share it the one whose detail starts with `detail`.
 */
const take = (view: EditorView, label: string, detail = ""): void => {
  const position = view.state.selection.main.head;
  const result = completeNames(
    new CompletionContext(view.state, position, false),
  );
  const option = result?.options.find(
    (candidate) =>
      candidate.label === label && (candidate.detail ?? "").startsWith(detail),
  );
  if (!result || !option) {
    throw new Error(`The list has no ${label}`);
  }
  if (typeof option.apply === "function") {
    option.apply(view, option, result.from, position);
  } else {
    const written = option.apply ?? option.label;
    view.dispatch({
      changes: { from: result.from, to: position, insert: written },
      selection: { anchor: result.from + written.length },
      userEvent: "input.complete",
    });
  }
};

const textOf = (view: EditorView): string => view.state.doc.toString();

/** The labels of the list at the caret, opened as Ctrl+Space opens it. */
const listed = (view: EditorView): string[] =>
  completeNames(
    new CompletionContext(view.state, view.state.selection.main.head, true),
  )?.options.map((option) => option.label) ?? [];

/** What a text gives on the values of the model, or null where it does not check. */
const valueOf = (text: string, target: ExpressionTarget) => {
  const analysis = analyzeExpression(text, model, target);
  return analysis.tree && analysis.lowered
    ? evaluateExpression(analysis.tree, analysis, valuesOfModel(model))
    : null;
};

afterEach(cleanup);

describe("completion", () => {
  it("opens the parenthesis of a function, and typing the closing one steps over it", () => {
    const view = editorOf("av");
    take(view, "AVERAGE");
    expect(textOf(view)).toBe("AVERAGE()");
    expect(view.state.selection.main.head).toBe(8);

    type(view, "Queue)");
    expect(textOf(view)).toBe("AVERAGE(Queue)");
    expect(view.state.selection.main.head).toBe(14);
  });

  it("opens the bracket of a window the same way", () => {
    const view = editorOf("alw", { kind: "constraint" });
    take(view, "ALWAYS", "[");
    expect(textOf(view)).toBe("ALWAYS[]");

    type(view, "0, 10](Queue < 5)");
    expect(textOf(view)).toBe("ALWAYS[0, 10](Queue < 5)");
  });

  it("leaves the closing parenthesis to the typing where text follows", () => {
    const view = editorOf("MAX(av, 2)");
    view.dispatch({ selection: { anchor: 6 } });
    take(view, "AVERAGE");
    expect(textOf(view)).toBe("MAX(AVERAGE(, 2)");

    type(view, "Queue)");
    expect(textOf(view)).toBe("MAX(AVERAGE(Queue), 2)");
  });

  it("writes only the name where a parenthesis already follows", () => {
    const view = editorOf("av(Queue)");
    view.dispatch({ selection: { anchor: 2 } });
    take(view, "AVERAGE");
    expect(textOf(view)).toBe("AVERAGE(Queue)");
    expect(view.state.selection.main.head).toBe(8);
  });

  it("takes a function and its parenthesis back in one undo", () => {
    const view = editorOf("");
    type(view, "av");
    take(view, "AVERAGE");
    expect(textOf(view)).toBe("AVERAGE()");

    undo(view);
    expect(textOf(view)).toBe("av");
  });

  it("lists nothing between quotes, and writes the quotes of a name found by its letters", () => {
    const quoted = editorOf('"Id');
    expect(
      completeNames(new CompletionContext(quoted.state, 3, true)),
    ).toBeNull();

    const view = editorOf('"Idle desks" + id');
    take(view, "Idle desks");
    expect(textOf(view)).toBe('"Idle desks" + "Idle desks"');
  });

  it("lists nothing in a text between single quotes, closed or not, and lists again after it", () => {
    const open = editorOf("'Qu");
    expect(
      completeNames(new CompletionContext(open.state, 3, true)),
    ).toBeNull();

    const closed = editorOf("'Queue' = ");
    expect(
      completeNames(new CompletionContext(closed.state, 3, true)),
    ).toBeNull();
    expect(
      completeNames(
        new CompletionContext(closed.state, closed.state.doc.length, true),
      )?.options.map((option) => option.label),
    ).toContain("Queue");

    // A double quote inside a text opens no name.
    const inches = editorOf(`'5" pipe' = Qu`);
    expect(
      completeNames(
        new CompletionContext(inches.state, inches.state.doc.length, false),
      )?.options.map((option) => option.label),
    ).toContain("Queue");
  });

  it("draws a text as it draws a number, and marks one compared with a number", () => {
    const view = editorOf("'open' = 3");
    expect(view.dom.querySelector(".cm-expression-text")?.textContent).toBe(
      "'open'",
    );
    expect(view.dom.querySelector(".cm-expression-error")).not.toBeNull();
  });

  it("writes the quotes of a parameter whose name is a word of the language, or holds a space", () => {
    const condition = editorOf("fal", { kind: "constraint" });
    take(condition, "FALSE");
    expect(textOf(condition)).toBe('"FALSE"');
    // The parameter, which is true, and not the word that is false.
    expect(valueOf(textOf(condition), { kind: "constraint" })).toBe(true);

    const number = editorOf("arr");
    take(number, "arrival rate");
    expect(textOf(number)).toBe('"arrival rate"');
    expect(valueOf(textOf(number), { kind: "metric" })).toBe(2);
  });

  it("lists a metric written in TypeScript, and not the metric being written", () => {
    const target: ExpressionTarget = { kind: "metric", self: "Load" };
    const names = listed(editorOf("", target));
    expect(names).toContain("Handwritten");
    expect(names).not.toContain("Load");

    const view = editorOf("han", target);
    take(view, "Handwritten");
    expect(textOf(view)).toBe("Handwritten");
    expect(analyzeExpression(textOf(view), model, target).diagnostics).toEqual(
      [],
    );
  });
});
