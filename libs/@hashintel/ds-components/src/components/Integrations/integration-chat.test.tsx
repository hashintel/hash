/**
 * @vitest-environment jsdom
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { noop } from "../../util/noop";
import { IntegrationChat, type IntegrationChatProps } from "./integration-chat";

// The popover watches the size of its trigger, which jsdom cannot report.
class ResizeObserverStub {
  observe = noop;
  unobserve = noop;
  disconnect = noop;
}

beforeEach(() => {
  vi.stubGlobal("ResizeObserver", ResizeObserverStub);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const Harness = (props: Partial<IntegrationChatProps>) => {
  const triggerRef = useRef<HTMLButtonElement>(null);

  return (
    <>
      <button ref={triggerRef} type="button">
        Edit
      </button>
      <IntegrationChat
        triggerRef={triggerRef}
        messages={[]}
        onSend={vi.fn()}
        onClose={vi.fn()}
        {...props}
      />
    </>
  );
};

// The window opens a moment after it is rendered.
const renderChat = async (props: Partial<IntegrationChatProps> = {}) => {
  render(<Harness {...props} />);

  return screen.findByRole<HTMLTextAreaElement>("textbox", { name: "Message" });
};

const conversation = [
  { id: "1", role: "user", text: "Map the License model" },
  { id: "2", role: "assistant", text: "Which type should it become?" },
] satisfies IntegrationChatProps["messages"];

describe("IntegrationChat", () => {
  it("opens with the field for a message in focus", async () => {
    const field = await renderChat();

    await waitFor(() => expect(document.activeElement).toBe(field));
  });

  it("says what to write, and offers the suggestions, before any message", async () => {
    await renderChat({ suggestions: ["Fix the mapping errors"] });

    expect(
      screen.getByText(/^Describe a change to this integration/),
    ).toBeDefined();
    expect(
      within(screen.getByRole("list", { name: "Suggestions" }))
        .getAllByRole("button")
        .map((button) => button.textContent),
    ).toEqual(["Fix the mapping errors"]);
  });

  it("sends a suggestion that is clicked", async () => {
    const onSend = vi.fn();

    await renderChat({ suggestions: ["Fix the mapping errors"], onSend });
    fireEvent.click(
      screen.getByRole("button", { name: /^Fix the mapping errors/ }),
    );

    expect(onSend.mock.calls).toEqual([["Fix the mapping errors"]]);
  });

  it("lists the messages in order, each with who wrote it", async () => {
    await renderChat({
      messages: conversation,
      suggestions: ["Fix the mapping errors"],
    });

    expect(
      within(screen.getByRole("log"))
        .getAllByRole("listitem")
        .map((message) => [
          message.getAttribute("data-role"),
          message.textContent,
        ]),
    ).toEqual([
      ["user", "You: Map the License model"],
      ["assistant", "Assistant: Which type should it become?"],
    ]);
    expect(screen.queryByRole("list", { name: "Suggestions" })).toBeNull();
    expect(screen.queryByText(/^Describe a change to this/)).toBeNull();
  });

  it("sends what is typed when Enter is pressed, trimmed, and empties the field", async () => {
    const onSend = vi.fn();
    const field = await renderChat({ onSend });

    fireEvent.change(field, { target: { value: "  Stop importing bots \n" } });
    fireEvent.keyDown(field, { key: "Enter" });

    expect(onSend.mock.calls).toEqual([["Stop importing bots"]]);
    expect(field.value).toBe("");
  });

  it("sends what is typed when the send button is clicked", async () => {
    const onSend = vi.fn();
    const field = await renderChat({ onSend });

    fireEvent.change(field, { target: { value: "Stop importing bots" } });
    fireEvent.click(screen.getByRole("button", { name: /^Send/ }));

    expect(onSend.mock.calls).toEqual([["Stop importing bots"]]);
  });

  it("keeps what is typed when Shift and Enter are pressed", async () => {
    const onSend = vi.fn();
    const field = await renderChat({ onSend });

    fireEvent.change(field, { target: { value: "Stop importing bots" } });
    fireEvent.keyDown(field, { key: "Enter", shiftKey: true });

    expect(onSend).not.toHaveBeenCalled();
    expect(field.value).toBe("Stop importing bots");
  });

  it("sends nothing while the field is blank", async () => {
    const onSend = vi.fn();
    const field = await renderChat({ onSend });
    const sendButton = screen.getByRole<HTMLButtonElement>("button", {
      name: /^Send/,
    });

    expect(sendButton.disabled).toBe(true);

    fireEvent.change(field, { target: { value: "   " } });
    fireEvent.keyDown(field, { key: "Enter" });

    expect(sendButton.disabled).toBe(true);
    expect(onSend).not.toHaveBeenCalled();
  });

  it("shows that a reply is on its way, and holds what is typed until it comes", async () => {
    const onSend = vi.fn();
    const field = await renderChat({
      messages: conversation.slice(0, 1),
      pending: true,
      onSend,
    });

    expect(
      within(screen.getByRole("log")).getByText("Writing a reply"),
    ).toBeDefined();

    fireEvent.change(field, { target: { value: "Stop importing bots" } });
    fireEvent.keyDown(field, { key: "Enter" });

    expect(onSend).not.toHaveBeenCalled();
    expect(field.value).toBe("Stop importing bots");
    expect(
      screen.getByRole<HTMLButtonElement>("button", { name: /^Send/ }).disabled,
    ).toBe(true);
  });

  it("reports that it was closed by its close button", async () => {
    const onClose = vi.fn();

    await renderChat({ onClose });
    fireEvent.click(screen.getByRole("button", { name: /^Close/ }));

    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });
});
