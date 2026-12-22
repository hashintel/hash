/** @vitest-environment jsdom */
import { cursorCharLeft, deleteCharBackward, undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import { cleanup, fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ExpressionEditor } from "./expression-editor";

import type { ExpressionModel } from "@hashintel/petrinaut-core";

const model: ExpressionModel = {
  places: [{ name: "Queue", count: 0 }],
  parameters: [],
  metrics: [],
};

const Field = ({
  value,
  onChange = () => {},
  readOnly = false,
  label = "Condition",
}: {
  value: string;
  onChange?: (text: string) => void;
  readOnly?: boolean;
  label?: string;
}) => (
  <ExpressionEditor
    label={label}
    value={value}
    onChange={onChange}
    model={model}
    target={{ kind: "constraint" }}
    valueContext="the initial marking"
    readOnly={readOnly}
  />
);

const viewIn = (container: HTMLElement): EditorView => {
  const editor = container.querySelector<HTMLElement>(".cm-editor");
  const view = editor ? EditorView.findFromDOM(editor) : null;
  if (!view) {
    throw new Error("The field has no editor");
  }
  return view;
};

/** Replaces the text as typing does. */
const write = (view: EditorView, text: string, userEvent = "input.type") =>
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: text },
    userEvent,
  });

/** Writes `text` at the caret as typing does, and leaves the caret `back` characters before its end. */
const type = (view: EditorView, text: string, back = 0) => {
  const { head } = view.state.selection.main;
  view.dispatch({
    changes: { from: head, insert: text },
    selection: { anchor: head + text.length - back },
    userEvent: "input.type",
  });
};

const chipsIn = (container: HTMLElement) =>
  container.querySelectorAll(".cm-expression-chip");

afterEach(cleanup);

describe("ExpressionEditor", () => {
  it("reports an edit made in it, and not a text it is given", () => {
    const onChange = vi.fn();
    const { container, rerender } = render(
      <Field value="" onChange={onChange} />,
    );
    const view = viewIn(container);
    write(view, "Queue > 5");
    expect(onChange).toHaveBeenCalledExactlyOnceWith("Queue > 5");

    rerender(<Field value="Queue <= 3" onChange={onChange} />);
    expect(view.state.doc.toString()).toBe("Queue <= 3");
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it("starts its undo again from a text its owner gives", () => {
    const { container, rerender } = render(<Field value="" />);
    const view = viewIn(container);
    write(view, "Queue>5");
    rerender(<Field value="Queue>5" />);
    // Leaving the field formats the text, as an edit of its own.
    write(view, "Queue > 5", "format");
    rerender(<Field value="Queue > 5" />);
    // The undo of the document takes the format back.
    rerender(<Field value="Queue>5" />);

    expect(undo(view)).toBe(false);
    expect(view.state.doc.toString()).toBe("Queue>5");

    // What is typed after it is undone as usual.
    write(view, "Queue>50");
    expect(undo(view)).toBe(true);
    expect(view.state.doc.toString()).toBe("Queue>5");
  });

  it("keeps its editor and its undo when its settings change", () => {
    const { container, rerender } = render(<Field value="" />);
    const view = viewIn(container);
    write(view, "Queue > 5");
    rerender(<Field value="Queue > 5" readOnly label="Condition of the run" />);

    expect(viewIn(container)).toBe(view);
    expect(view.state.readOnly).toBe(true);
    expect(view.contentDOM.getAttribute("contenteditable")).toBe("false");
    expect(view.contentDOM.getAttribute("aria-label")).toBe(
      "Condition of the run",
    );

    rerender(<Field value="Queue > 5" />);
    expect(view.state.readOnly).toBe(false);
    expect(undo(view)).toBe(true);
    expect(view.state.doc.toString()).toBe("");
  });

  it("applies the fix of an error, and offers none where it cannot be edited", () => {
    const onChange = vi.fn();
    const { container, getByRole, queryByRole, rerender } = render(
      <Field value="Quue <= 3" onChange={onChange} readOnly />,
    );
    const view = viewIn(container);
    expect(getByRole("status").textContent).toContain("Quue");
    expect(queryByRole("button", { name: "Use Queue" })).toBeNull();

    rerender(<Field value="Quue <= 3" onChange={onChange} />);
    fireEvent.click(getByRole("button", { name: "Use Queue" }));
    expect(view.state.doc.toString()).toBe("Queue <= 3");
    expect(onChange).toHaveBeenCalledExactlyOnceWith("Queue <= 3");
  });

  it("draws no chip around the caret, so Backspace takes one letter of the name the caret stands in", () => {
    const { container } = render(<Field value="" />);
    const view = viewIn(container);

    type(view, "Queue");
    expect(chipsIn(container), "a name being typed").toHaveLength(0);
    cursorCharLeft(view);
    expect(view.state.selection.main.head).toBe(4);
    expect(chipsIn(container), "the caret stands in the name").toHaveLength(0);

    view.dispatch({ selection: { anchor: 0 } });
    expect(chipsIn(container), "the caret left the name").toHaveLength(1);

    view.dispatch({ selection: { anchor: 4 } });
    deleteCharBackward(view);
    expect(view.state.doc.toString()).toBe("Quee");
  });

  it("marks no error on a quoted name while it is typed before the quote that closes it", () => {
    const { container } = render(<Field value="" />);
    const view = viewIn(container);
    const marked = () => container.querySelectorAll(".cm-expression-error");

    type(view, '"Idle des"', 1);
    expect(marked()).toHaveLength(0);

    view.dispatch({ selection: { anchor: view.state.doc.length } });
    expect(marked()).not.toHaveLength(0);
  });

  it("says a text is invalid where the row under it shows an error", () => {
    const { container, rerender } = render(<Field value="Queue <=" />);
    const view = viewIn(container);
    const invalid = () => view.contentDOM.getAttribute("aria-invalid");

    expect(invalid(), "left unfinished").toBe("true");
    fireEvent.focus(view.contentDOM);
    expect(invalid(), "unfinished while it is written").toBe("false");
    fireEvent.blur(view.contentDOM);
    expect(invalid()).toBe("true");

    rerender(<Field value="Queue <= 3" />);
    expect(invalid()).toBe("false");
    rerender(<Field value="Lost <= 3" />);
    expect(invalid()).toBe("true");
  });

  it("formats an edited text when it is left, and not one its owner gave since", () => {
    const onChange = vi.fn();
    const { container, rerender } = render(
      <Field value="" onChange={onChange} />,
    );
    const view = viewIn(container);
    const leave = () => fireEvent.blur(view.contentDOM);

    write(view, "Queue>5");
    // The owner answers the edit with another text.
    rerender(<Field value="Queue<=3" onChange={onChange} />);
    leave();
    expect(view.state.doc.toString()).toBe("Queue<=3");
    expect(onChange).toHaveBeenCalledExactlyOnceWith("Queue>5");

    write(view, "Queue<=4");
    leave();
    expect(view.state.doc.toString()).toBe("Queue <= 4");
    expect(onChange).toHaveBeenLastCalledWith("Queue <= 4");
  });
});
