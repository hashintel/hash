/** @vitest-environment jsdom */
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { definePetrinautPlugin } from "../plugins/define-petrinaut-plugin";
import { renderPlugins } from "../plugins/plugins-test-harness";
import { ExpressionEditor } from "./expression-editor";
import { useExpressionAssistant } from "./use-expression-assistant";

import type {
  AssistantEditReply,
  AssistantEditRequest,
} from "../plugins/assistant-edit";
import type { ExpressionModel } from "@hashintel/petrinaut-core";

const queue: ExpressionModel = {
  places: [{ name: "Queue", count: 4 }],
  parameters: [],
  metrics: [],
};

const edit = vi.fn(
  (_request: AssistantEditRequest): Promise<AssistantEditReply> =>
    Promise.resolve({ kind: "edit", text: "Queue <= 3", note: "" }),
);

const editingPlugin = definePetrinautPlugin(
  { id: "test.editing", name: "Editing", assistant: true },
  { assistant: { content: <p>Plugin chat</p>, edit } },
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
});

describe("useExpressionAssistant", () => {
  it("has the field ask the plugin assistant's edit, and take what it writes", async () => {
    const onChange = vi.fn();
    renderPlugins([editingPlugin], <Field onChange={onChange} />);

    fireEvent.click(screen.getByRole("button", openButton));
    const line = screen.getByRole("textbox", {
      name: "What the expression should give",
    });
    fireEvent.change(line, { target: { value: "at most three waiting" } });
    fireEvent.keyDown(line, { key: "Enter" });

    await waitFor(() => expect(onChange).toHaveBeenCalledWith("Queue <= 3"));
    expect(edit).toHaveBeenCalledTimes(1);
    expect(edit.mock.calls[0]?.[0]).toMatchObject({
      instruction: "at most three waiting",
      text: "Queue > 5",
      selection: null,
      target: { language: "petrinaut-expression", label: 'Constraint "Short"' },
      previous: [],
    });
    expect(edit.mock.calls[0]?.[0].guidance).toContain("`Queue`");
  });

  it("offers no request where the assistant has no edit, or none runs", () => {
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
