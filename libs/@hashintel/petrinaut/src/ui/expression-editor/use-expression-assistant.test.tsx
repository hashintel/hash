/** @vitest-environment jsdom */
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { definePetrinautPlugin } from "../plugins/define-petrinaut-plugin";
import { renderPlugins } from "../plugins/plugins-test-harness";
import { ExpressionEditor } from "./expression-editor";
import { useExpressionAssistant } from "./use-expression-assistant";

import type { TextEditReply, TextEditRequest } from "../plugins/text-edit";
import type { ExpressionModel } from "@hashintel/petrinaut-core";

const queue: ExpressionModel = {
  places: [{ name: "Queue", count: 4 }],
  parameters: [],
  metrics: [],
};

const edit = vi.fn((_request: TextEditRequest): Promise<TextEditReply> =>
  Promise.resolve({ kind: "edit", text: "Queue <= 3", note: "" }),
);

const editingPlugin = definePetrinautPlugin(
  { id: "test.editing", name: "Editing", textEdit: true },
  { textEdit: { edit } },
);

const otherEdit = vi.fn((_request: TextEditRequest): Promise<TextEditReply> =>
  Promise.resolve({ kind: "edit", text: "Queue <= 9", note: "" }),
);

const chatAndEditPlugin = definePetrinautPlugin(
  {
    id: "test.chat-and-edit",
    name: "Chat and edit",
    assistant: true,
    textEdit: true,
  },
  {
    assistant: { content: <p>Plugin chat</p> },
    textEdit: { edit: otherEdit },
  },
);

const chatOnlyPlugin = definePetrinautPlugin(
  { id: "test.chat-only", name: "Chat only", assistant: true },
  { assistant: { content: <p>Plugin chat</p> } },
);

const Field = ({ onChange }: { onChange: (text: string) => void }) => (
  <ExpressionEditor
    label="Constraint condition"
    value="Queue > 5"
    model={queue}
    target={{ kind: "constraint" }}
    valueContext="the initial marking"
    assistant={useExpressionAssistant('Constraint "Short"')}
    onChange={onChange}
  />
);

const openButton = { name: "Write with the assistant" };

afterEach(() => {
  cleanup();
  edit.mockClear();
  otherEdit.mockClear();
});

const ask = (words: string) => {
  fireEvent.click(screen.getByRole("button", openButton));
  const line = screen.getByRole("textbox", {
    name: "What the expression should give",
  });
  fireEvent.change(line, { target: { value: words } });
  fireEvent.keyDown(line, { key: "Enter" });
};

describe("useExpressionAssistant", () => {
  it("has the field ask the plugin's text edit, and take what it writes", async () => {
    const onChange = vi.fn();
    renderPlugins([editingPlugin], <Field onChange={onChange} />);

    ask("at most three waiting");

    await waitFor(() => expect(onChange).toHaveBeenCalledWith("Queue <= 3"));
    expect(edit).toHaveBeenCalledTimes(1);
    expect(edit.mock.calls[0]?.[0]).toMatchObject({
      instruction: "at most three waiting",
      text: "Queue > 5",
      selection: null,
      target: { language: "petrinaut-expression", label: 'Constraint "Short"' },
    });
    const asked = edit.mock.calls[0]![0];
    expect(asked.guidance).toContain("`Queue`");
    // The request carries the check of the field.
    await expect(asked.check("Queue <= 3")).resolves.toEqual([]);
    await expect(asked.check("Quue <= 3")).resolves.toEqual([
      expect.stringContaining("on `Quue`") as unknown,
    ]);
  });

  it("asks the plugin of the assistant shown where it writes text, and else the first that does", async () => {
    const onChange = vi.fn();
    const { unmount } = renderPlugins(
      [editingPlugin, chatAndEditPlugin],
      <Field onChange={onChange} />,
    );
    ask("fewer");
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("Queue <= 9"));
    expect(edit).not.toHaveBeenCalled();
    unmount();

    renderPlugins(
      [chatOnlyPlugin, editingPlugin],
      <Field onChange={onChange} />,
    );
    ask("fewer");
    await waitFor(() => expect(onChange).toHaveBeenCalledWith("Queue <= 3"));
  });

  it("offers no request where no running plugin writes text", () => {
    const { unmount } = renderPlugins(
      [chatOnlyPlugin],
      <Field onChange={() => {}} />,
    );
    expect(screen.queryByRole("button", openButton)).toBeNull();
    unmount();

    renderPlugins([], <Field onChange={() => {}} />);
    expect(screen.queryByRole("button", openButton)).toBeNull();
  });
});
