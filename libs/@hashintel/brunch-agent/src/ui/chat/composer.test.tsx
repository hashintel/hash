/** @vitest-environment jsdom */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { createRef } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";

import { ConversationRuntimeProvider } from "../conversation-runtime";
import { Composer, type ComposerProps } from "./composer";

import type {
  ConversationSource,
  ConversationView,
} from "../../client/conversation/conversation-view";

afterEach(cleanup);

const viewOf = (view: Partial<ConversationView> = {}): ConversationView => ({
  messages: [],
  isRunning: false,
  stopPending: false,
  mayStop: view.isRunning ?? false,
  calls: {},
  outOfDate: false,
  notice: undefined,
  ...view,
});

const settableSource = (initial: ConversationView) => {
  let current = initial;
  const listeners = new Set<() => void>();
  const source: ConversationSource = {
    subscribe: (listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getView: () => current,
    actions: {
      send: vi.fn(),
      stop: vi.fn(),
      respondToApproval: vi.fn(),
      retrySend: vi.fn(),
      dismissNotice: vi.fn(),
    },
  };
  return {
    source,
    set: (next: ConversationView) => {
      act(() => {
        current = next;
        for (const listener of listeners) listener();
      });
    },
  };
};

const renderComposer = (
  view: ConversationView = viewOf(),
  props: Partial<ComposerProps> = {},
) => {
  const fixed = settableSource(view);
  const result = render(
    <ConversationRuntimeProvider source={fixed.source}>
      <Composer inputRef={createRef()} isOpen textEntry {...props} />
    </ConversationRuntimeProvider>,
  );
  return { ...fixed, ...result };
};

const textField = () =>
  screen.getByRole<HTMLTextAreaElement>("textbox", {
    name: "Message AI assistant",
  });
const sendButton = () =>
  screen.getByRole<HTMLButtonElement>("button", { name: "Send message" });
const stopButton = () =>
  screen.queryByRole<HTMLButtonElement>("button", {
    name: "Stop AI response",
  });
const type = (value: string) =>
  fireEvent.change(textField(), { target: { value } });
const pressEnter = (shiftKey = false) =>
  fireEvent.keyDown(textField(), { key: "Enter", shiftKey });

describe("Composer", () => {
  test("Send is disabled while the text is empty or whitespace", () => {
    renderComposer();
    expect(sendButton().disabled).toBe(true);
    type("   \n ");
    expect(sendButton().disabled).toBe(true);
    type(" Model arrivals ");
    expect(sendButton().disabled).toBe(false);
  });

  test("Send sends the text through the runtime once, and clears it", () => {
    const { source } = renderComposer();
    type("Model arrivals");
    fireEvent.click(sendButton());
    expect(source.actions.send).toHaveBeenCalledExactlyOnceWith({
      text: "Model arrivals",
    });
    expect(textField().value).toBe("");
  });

  test("Enter sends, and Shift+Enter doesn't", () => {
    const { source } = renderComposer();
    type("First line");
    pressEnter(true);
    expect(source.actions.send).not.toHaveBeenCalled();
    pressEnter();
    expect(source.actions.send).toHaveBeenCalledExactlyOnceWith({
      text: "First line",
    });
  });

  test("Enter with no text sends nothing", () => {
    const { source } = renderComposer();
    pressEnter();
    type("   ");
    pressEnter();
    expect(source.actions.send).not.toHaveBeenCalled();
  });

  test("nothing is sent while a reply runs, and Stop takes Send's place", () => {
    const { source } = renderComposer(viewOf({ isRunning: true }));
    type("Next question");
    pressEnter();
    expect(source.actions.send).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Send message" })).toBeNull();
    expect(stopButton()).not.toBeNull();
  });

  test("Enter adds no line while a reply runs, and Shift+Enter still does", () => {
    renderComposer(viewOf({ isRunning: true }));
    type("Next question");
    // `fireEvent` returns false when the default action was prevented.
    expect(fireEvent.keyDown(textField(), { key: "Enter" })).toBe(false);
    expect(
      fireEvent.keyDown(textField(), { key: "Enter", shiftKey: true }),
    ).toBe(true);
    expect(
      fireEvent.keyDown(textField(), { key: "Enter", isComposing: true }),
      "An IME confirmation keeps its default.",
    ).toBe(true);
  });

  test("Enter's default is prevented when idle, with text or without", () => {
    renderComposer();
    expect(fireEvent.keyDown(textField(), { key: "Enter" })).toBe(false);
    type("   ");
    expect(fireEvent.keyDown(textField(), { key: "Enter" })).toBe(false);
    type("Model arrivals");
    expect(fireEvent.keyDown(textField(), { key: "Enter" })).toBe(false);
  });

  test("Enter's default is prevented while a takeover is in charge", () => {
    renderComposer(viewOf(), {
      takeover: { onSubmit: vi.fn(), sendable: false },
    });
    expect(fireEvent.keyDown(textField(), { key: "Enter" })).toBe(false);
  });

  test("Stop is drawn only while the view allows it", () => {
    const { set } = renderComposer(viewOf({ isRunning: true, mayStop: false }));
    expect(stopButton()).toBeNull();
    expect(screen.queryByRole("button", { name: "Send message" })).toBeNull();
    set(viewOf({ isRunning: true, mayStop: true }));
    expect(stopButton()).not.toBeNull();
  });

  test("Stop calls the runtime's cancel", () => {
    const { source } = renderComposer(viewOf({ isRunning: true }));
    const stop = stopButton();
    if (stop === null) throw new Error("Stop isn't drawn.");
    fireEvent.click(stop);
    expect(source.actions.stop).toHaveBeenCalledOnce();
  });

  test("Stop shows a pending state until the reply stops, and stays clickable", () => {
    const { source, set } = renderComposer(viewOf({ isRunning: true }));
    const stop = stopButton();
    if (stop === null) throw new Error("Stop isn't drawn.");
    expect(stop.getAttribute("data-pending")).toBeNull();
    fireEvent.click(stop);

    set(viewOf({ isRunning: true, stopPending: true }));
    const pending = stopButton();
    if (pending === null) throw new Error("Stop isn't drawn while pending.");
    expect(pending.getAttribute("data-pending")).toBe("true");
    expect(pending.getAttribute("aria-busy")).toBe("true");
    expect(pending.disabled).toBe(false);
    fireEvent.click(pending);
    expect(
      source.actions.stop,
      "A second Stop still reaches the source.",
    ).toHaveBeenCalledTimes(2);

    set(viewOf());
    expect(stopButton()).toBeNull();
    expect(sendButton()).not.toBeNull();
  });

  test.each([
    ["the keyboard", 0],
    ["a click that leaves it focused", 1],
  ])(
    "Stop pressed with %s hands focus to the text field when the reply stops",
    (_, detail) => {
      const { set } = renderComposer(viewOf({ isRunning: true }));
      const stop = stopButton();
      if (stop === null) throw new Error("Stop isn't drawn.");
      act(() => stop.focus());
      fireEvent.click(stop, { detail });
      set(viewOf({ isRunning: true, stopPending: true }));
      expect(document.activeElement).toBe(stopButton());

      set(viewOf());
      expect(stopButton()).toBeNull();
      expect(document.activeElement).toBe(textField());
    },
  );

  // jsdom keeps focus on a button that becomes disabled, where a browser
  // drops it to the page, so these check focus as soon as Send is pressed,
  // before the cleared text disables it.
  test.each([
    ["the keyboard", 0],
    ["a click", 1],
  ])(
    "Send pressed with %s puts focus in the text field, and it stays there when the reply starts",
    (_, detail) => {
      const { source, set } = renderComposer();
      type("Model arrivals");
      const send = sendButton();
      act(() => send.focus());
      fireEvent.click(send, { detail });
      expect(source.actions.send).toHaveBeenCalledOnce();
      expect(textField().value).toBe("");
      expect(document.activeElement).toBe(textField());

      set(viewOf({ isRunning: true }));
      expect(screen.queryByRole("button", { name: "Send message" })).toBeNull();
      expect(document.activeElement).toBe(textField());
    },
  );

  test("a takeover's Send pressed puts focus in the text field, and it stays there when the reply starts", () => {
    const onSubmit = vi.fn();
    const { set } = renderComposer(viewOf(), {
      takeover: { onSubmit, sendable: true, submitLabel: "Send answers" },
    });
    const send = screen.getByRole("button", { name: "Send answers" });
    act(() => send.focus());
    fireEvent.click(send, { detail: 1 });
    expect(onSubmit).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(textField());

    set(viewOf({ isRunning: true }));
    expect(screen.queryByRole("button", { name: "Send answers" })).toBeNull();
    expect(document.activeElement).toBe(textField());
  });

  test("Enter in the text field keeps focus there when the reply starts", () => {
    const { set } = renderComposer();
    type("Model arrivals");
    act(() => textField().focus());
    pressEnter();
    set(viewOf({ isRunning: true }));
    expect(document.activeElement).toBe(textField());
  });

  test("a reply that starts by itself leaves focus outside the composer where it is", () => {
    const outside = document.createElement("button");
    outside.textContent = "Canvas";
    document.body.append(outside);
    try {
      const { set } = renderComposer();
      act(() => outside.focus());
      set(viewOf({ isRunning: true }));
      expect(screen.queryByRole("button", { name: "Send message" })).toBeNull();
      expect(document.activeElement).toBe(outside);
    } finally {
      outside.remove();
    }
  });

  test("a reply that ends by itself leaves focus outside the composer where it is", () => {
    const outside = document.createElement("button");
    outside.textContent = "Canvas";
    document.body.append(outside);
    try {
      const { set } = renderComposer(viewOf({ isRunning: true }));
      act(() => outside.focus());
      set(viewOf());
      expect(stopButton()).toBeNull();
      expect(document.activeElement).toBe(outside);
    } finally {
      outside.remove();
    }
  });

  test("without a text field, focus on a Stop that goes away is left to the page", () => {
    const { set } = renderComposer(viewOf({ isRunning: true }), {
      textEntry: false,
    });
    const stop = stopButton();
    if (stop === null) throw new Error("Stop isn't drawn.");
    act(() => stop.focus());
    fireEvent.click(stop);
    set(viewOf());
    expect(stopButton()).toBeNull();
    expect(document.activeElement).toBe(document.body);
  });

  test("a host control's submit doesn't send the text", () => {
    const { source } = renderComposer(viewOf(), {
      // oxlint-disable-next-line react/button-has-type -- The missing type is the case under test.
      control: <button aria-label="Host control">Host</button>,
    });
    type("Unsent draft");
    fireEvent.click(screen.getByRole("button", { name: "Host control" }));
    expect(source.actions.send).not.toHaveBeenCalled();
    expect(textField().value).toBe("Unsent draft");
  });

  test("a takeover's Send acts instead of sending the text", () => {
    const onSubmit = vi.fn();
    const { source } = renderComposer(viewOf(), {
      takeover: { onSubmit, sendable: true, submitLabel: "Send answers" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send answers" }));
    type("An answer");
    pressEnter();
    expect(onSubmit).toHaveBeenCalledTimes(2);
    expect(source.actions.send).not.toHaveBeenCalled();
  });
});
