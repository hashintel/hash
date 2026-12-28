/** @vitest-environment jsdom */
import { undo } from "@codemirror/commands";
import { EditorView } from "@codemirror/view";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ExpressionEditor } from "../expression-editor";

import type { TextEditReply, TextEditRequest } from "../../plugins/text-edit";
import type { ExpressionAssistant } from "../assistant";
import type {
  ExpressionModel,
  ExpressionTarget,
} from "@hashintel/petrinaut-core";

const queue: ExpressionModel = {
  places: [{ name: "Queue", count: 4 }],
  parameters: [],
  metrics: [],
};

const constraint: ExpressionTarget = { kind: "constraint" };

/** One call the assistant got, with the way to answer it. */
type Asked = TextEditRequest & {
  answer: (reply: TextEditReply) => void;
};

const edit = (text: string): TextEditReply => ({
  kind: "edit",
  text,
  note: "",
});

/** An assistant that keeps each call it gets, and answers when the test says so. */
const scripted = () => {
  const asked: Asked[] = [];
  const assistant: ExpressionAssistant = {
    label: 'Constraint "Short"',
    edit: (request) =>
      new Promise((resolve) => {
        asked.push({ ...request, answer: resolve });
      }),
  };
  return { assistant, asked };
};

const Field = ({
  value,
  assistant,
  onChange = () => {},
  model = queue,
  readOnly = false,
}: {
  value: string;
  assistant: ExpressionAssistant;
  onChange?: (text: string) => void;
  model?: ExpressionModel;
  readOnly?: boolean;
}) => (
  <ExpressionEditor
    label="Condition"
    value={value}
    onChange={onChange}
    model={model}
    target={constraint}
    valueContext="the initial marking"
    readOnly={readOnly}
    assistant={assistant}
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

const openButton = { name: "Write with the assistant" };
const requestLine = { name: "What the expression should give" };

/** The line the request is typed in, or null while the field is its text. */
const requestOf = () =>
  screen.queryByRole<HTMLInputElement>("textbox", requestLine);

/** Turns the field into a request, and gives the line it is typed in. */
const openRequest = (): HTMLInputElement => {
  fireEvent.click(screen.getByRole("button", openButton));
  return screen.getByRole<HTMLInputElement>("textbox", requestLine);
};

/** Types a request and presses Enter. */
const ask = (words: string): void => {
  const line = openRequest();
  fireEvent.change(line, { target: { value: words } });
  fireEvent.keyDown(line, { key: "Enter" });
};

/** Answers the first call the assistant got, and lets the field take the answer. */
const answer = async (asked: Asked[], reply: TextEditReply): Promise<void> => {
  const [call] = asked;
  if (!call) {
    throw new Error("The assistant was not asked");
  }
  await act(async () => {
    call.answer(reply);
    // The answer reaches the field once the promises it goes through settle.
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  });
};

afterEach(cleanup);

describe("the request in words", () => {
  it("replaces the text with the expression written, formatted, as one edit that undo takes back", async () => {
    const onChange = vi.fn();
    const { assistant, asked } = scripted();
    const { container } = render(
      <Field value="Queue > 5" onChange={onChange} assistant={assistant} />,
    );
    const view = viewIn(container);

    ask("at most three waiting");
    expect(asked[0]).toMatchObject({
      instruction: "at most three waiting",
      text: "Queue > 5",
      selection: null,
      target: { language: "petrinaut-expression", label: 'Constraint "Short"' },
    });
    await answer(asked, edit("Queue<=3"));

    expect(view.state.doc.toString()).toBe("Queue <= 3");
    expect(onChange).toHaveBeenCalledExactlyOnceWith("Queue <= 3");
    // The field is its text again, with the keyboard.
    expect(requestOf()).toBeNull();
    expect(document.activeElement).toBe(view.contentDOM);

    expect(undo(view)).toBe(true);
    expect(view.state.doc.toString()).toBe("Queue > 5");
    expect(undo(view)).toBe(false);
  });

  it("says why nothing was written, and keeps the text", async () => {
    const onChange = vi.fn();
    const { assistant, asked } = scripted();
    const { container } = render(
      <Field value="Queue > 5" onChange={onChange} assistant={assistant} />,
    );

    ask("the time since the last arrival");
    await answer(asked, {
      kind: "declined",
      note: "Tokens carry no arrival time.",
    });

    expect(screen.getByRole("alert").textContent).toBe(
      "Tokens carry no arrival time.",
    );
    expect(viewIn(container).state.doc.toString()).toBe("Queue > 5");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("leaves a text its owner gave while the expression was being written", async () => {
    const onChange = vi.fn();
    const { assistant, asked } = scripted();
    const { container, rerender } = render(
      <Field value="Queue > 5" onChange={onChange} assistant={assistant} />,
    );
    const view = viewIn(container);

    ask("at most three waiting");
    rerender(
      <Field value="Queue >= 1" onChange={onChange} assistant={assistant} />,
    );
    await answer(asked, edit("Queue <= 3"));

    expect(view.state.doc.toString()).toBe("Queue >= 1");
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByRole("alert").textContent).toContain("Ask again.");
    // The request is still there to be asked again.
    expect(requestOf()?.value).toBe("at most three waiting");
  });

  it("writes nothing for an answer that comes after the request was stopped", async () => {
    const onChange = vi.fn();
    const { assistant, asked } = scripted();
    const { container } = render(
      <Field value="Queue > 5" onChange={onChange} assistant={assistant} />,
    );
    const view = viewIn(container);

    ask("at most three waiting");
    fireEvent.click(screen.getByRole("button", { name: "Stop writing" }));
    expect(asked[0]?.signal.aborted).toBe(true);
    await answer(asked, edit("Queue <= 3"));

    expect(view.state.doc.toString()).toBe("Queue > 5");
    expect(onChange).not.toHaveBeenCalled();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("takes an expression whatever the check says of it, and marks one that does not pass", async () => {
    const written = async (model: ExpressionModel) => {
      const onChange = vi.fn();
      const { assistant, asked } = scripted();
      const { container, rerender, unmount } = render(
        <Field value="Queue > 5" onChange={onChange} assistant={assistant} />,
      );
      ask("at most three waiting");
      // The net changes while the assistant writes.
      rerender(
        <Field
          value="Queue > 5"
          onChange={onChange}
          assistant={assistant}
          model={model}
        />,
      );
      await answer(asked, edit("Queue <= 3"));
      const text = viewIn(container).state.doc.toString();
      const asking = requestOf() !== null;
      const marked =
        container.querySelector(".cm-expression-error, [data-error]") !== null;
      unmount();
      return { text, asking, marked, reported: onChange.mock.calls.length };
    };

    // The place holds more tokens: the expression reads the same names.
    expect(
      await written({ ...queue, places: [{ name: "Queue", count: 9 }] }),
    ).toEqual({
      text: "Queue <= 3",
      asking: false,
      marked: false,
      reported: 1,
    });
    // The place is renamed: the expression reads a name that is gone, and
    // the field takes it and marks it, as it marks what is typed.
    expect(
      await written({ ...queue, places: [{ name: "Line", count: 4 }] }),
    ).toEqual({ text: "Queue <= 3", asking: false, marked: true, reported: 1 });
  });

  it("closes a request under way when the field turns read-only, and stays its text after", async () => {
    const onChange = vi.fn();
    const { assistant, asked } = scripted();
    const { container, rerender } = render(
      <Field value="Queue > 5" onChange={onChange} assistant={assistant} />,
    );
    const view = viewIn(container);

    ask("at most three waiting");
    rerender(
      <Field
        value="Queue > 5"
        onChange={onChange}
        assistant={assistant}
        readOnly
      />,
    );
    expect(requestOf()).toBeNull();
    expect(screen.queryByRole("button", openButton)).toBeNull();
    expect(asked[0]?.signal.aborted).toBe(true);

    // The answer comes too late to be taken.
    await answer(asked, edit("Queue <= 3"));
    expect(view.state.doc.toString()).toBe("Queue > 5");
    expect(onChange).not.toHaveBeenCalled();

    rerender(
      <Field value="Queue > 5" onChange={onChange} assistant={assistant} />,
    );
    expect(requestOf()).toBeNull();
    expect(screen.queryByRole("button", openButton)).not.toBeNull();
  });

  it("asks for a fix on Enter with no words, where there is one to make", async () => {
    const { assistant, asked } = scripted();
    const { container, rerender } = render(
      <Field value="Queue <= 3" assistant={assistant} />,
    );
    const nothingToFix = openRequest();
    fireEvent.keyDown(nothingToFix, { key: "Enter" });
    expect(asked).toHaveLength(0);
    fireEvent.keyDown(nothingToFix, { key: "Escape" });

    rerender(<Field value="Quue <= 3" assistant={assistant} />);
    const line = openRequest();
    expect(line.placeholder).toContain("press Enter to fix it");
    fireEvent.keyDown(line, { key: "Enter" });
    expect(asked[0]?.instruction).toContain("Fix the expression");
    expect(asked[0]?.text).toBe("Quue <= 3");
    // The request carries the check of the field, which says what to fix.
    await expect(asked[0]?.check("Quue <= 3")).resolves.toEqual([
      expect.stringContaining("on `Quue`") as unknown,
    ]);

    await answer(asked, edit("Queue <= 3"));
    expect(viewIn(container).state.doc.toString()).toBe("Queue <= 3");
  });

  it("gives the keyboard back to the text on Esc and on the close button", () => {
    const { assistant } = scripted();
    const { container } = render(
      <Field value="Queue > 5" assistant={assistant} />,
    );
    const view = viewIn(container);

    const line = openRequest();
    expect(document.activeElement).toBe(line);
    fireEvent.keyDown(line, { key: "Escape" });
    expect(requestOf()).toBeNull();
    expect(document.activeElement).toBe(view.contentDOM);

    const again = openRequest();
    expect(document.activeElement).toBe(again);
    fireEvent.click(
      screen.getByRole("button", { name: "Back to the expression" }),
    );
    expect(requestOf()).toBeNull();
    expect(document.activeElement).toBe(view.contentDOM);
  });
});
