/** @vitest-environment jsdom */
import { ThreadPrimitive } from "@assistant-ui/react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { userEvent, type UserEvent } from "@testing-library/user-event";
import { createRef } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";

import {
  composerField,
  focusComposerAtEnd,
  pressInComposer,
  readComposerText,
  replaceComposerText,
  typeInComposer,
} from "../../../testing/composer-field";
import { source } from "../../thread/testing/source";
import { ThreadRuntimeProvider } from "../thread-runtime";
import { Composer, type ComposerProps } from "./composer";

import type { ThreadView } from "../../thread/view";

afterEach(cleanup);

const viewOf = (view: Partial<ThreadView> = {}): ThreadView => ({
  messages: [],
  isRunning: false,
  stopPending: false,
  mayStop: view.isRunning ?? false,
  calls: {},
  outOfDate: false,
  notice: undefined,
  ...view,
});

const renderComposer = (
  view: ThreadView = viewOf(),
  props: Partial<ComposerProps> = {},
) => {
  const settable = source(view, {
    send: vi.fn(),
    stop: vi.fn(),
    respondToApproval: vi.fn(),
    retrySend: vi.fn(),
    reconnect: vi.fn(),
    dismissNotice: vi.fn(),
  });
  const result = render(
    <ThreadRuntimeProvider source={settable}>
      <Composer inputRef={createRef()} textEntry {...props} />
    </ThreadRuntimeProvider>,
  );
  return {
    ...result,
    source: settable,
    set: (next: ThreadView) => act(() => settable.set(next)),
  };
};

const textField = () => composerField();
const sendButton = () =>
  screen.getByRole<HTMLButtonElement>("button", { name: "Send message" });
const stopButton = () =>
  screen.queryByRole<HTMLButtonElement>("button", {
    name: "Stop AI response",
  });
/** Replaces the field's text, as a person selecting all and typing. */
const type = (value: string) => replaceComposerText(textField(), value);
/** True when Enter's default action was prevented. */
const pressEnter = (init: KeyboardEventInit = {}) =>
  pressInComposer(textField(), "Enter", init);

describe("Composer", () => {
  test("Send is disabled while the text is empty or whitespace", async () => {
    renderComposer();
    expect(sendButton().disabled).toBe(true);
    await type("   \n ");
    expect(sendButton().disabled).toBe(true);
    await type(" Model arrivals ");
    expect(sendButton().disabled).toBe(false);
  });

  test("Send sends the text through the runtime once, and clears it", async () => {
    const { source } = renderComposer();
    await type("Model arrivals");
    await act(async () => {
      fireEvent.click(sendButton());
    });
    expect(source.actions.send).toHaveBeenCalledExactlyOnceWith({
      text: "Model arrivals",
    });
    expect(await readComposerText()).toBe("");
  });

  test("Enter sends, and Shift+Enter doesn't", async () => {
    const { source } = renderComposer();
    await type("First line");
    await pressEnter({ shiftKey: true });
    expect(source.actions.send).not.toHaveBeenCalled();
    await typeInComposer(textField(), "Second line");
    await pressEnter();
    expect(source.actions.send).toHaveBeenCalledExactlyOnceWith({
      text: "First line\nSecond line",
    });
  });

  test("Enter with no text sends nothing", async () => {
    const { source } = renderComposer();
    await focusComposerAtEnd(textField());
    await pressEnter();
    await type("   ");
    await pressEnter();
    expect(source.actions.send).not.toHaveBeenCalled();
  });

  test("nothing is sent while a reply runs, and Stop takes Send's place", async () => {
    const { source } = renderComposer(viewOf({ isRunning: true }));
    await type("Next question");
    await pressEnter();
    expect(source.actions.send).not.toHaveBeenCalled();
    expect(screen.queryByRole("button", { name: "Send message" })).toBeNull();
    expect(stopButton()).not.toBeNull();
  });

  test("Enter adds no line while a reply runs, and Shift+Enter still does", async () => {
    renderComposer(viewOf({ isRunning: true }));
    await type("Next question");
    expect(await pressEnter()).toBe(true);
    expect(await readComposerText()).toBe("Next question");
    await pressEnter({ shiftKey: true });
    expect(await readComposerText()).toBe("Next question\n");
    // An IME confirmation's Enter arrives inside a composition.
    act(() => {
      fireEvent.compositionStart(textField());
    });
    expect(
      await pressEnter({ isComposing: true, keyCode: 229 }),
      "An IME confirmation keeps its default.",
    ).toBe(false);
  });

  test("Enter's default is prevented when idle, with text or without", async () => {
    renderComposer();
    await focusComposerAtEnd(textField());
    expect(await pressEnter()).toBe(true);
    await type("   ");
    expect(await pressEnter()).toBe(true);
    await type("Model arrivals");
    expect(await pressEnter()).toBe(true);
  });

  test("Enter's default is prevented while a takeover is in charge", async () => {
    renderComposer(viewOf(), {
      takeover: { onSubmit: vi.fn(), sendable: false },
    });
    await focusComposerAtEnd(textField());
    expect(await pressEnter()).toBe(true);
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

  // Each press is a person's: a pointer click, or Enter or Space on a
  // focused Send, which user-event turns into the click a browser fires.
  // Focus is read as the send starts, before its cleared text disables Send
  // (a browser then drops focus from the disabled button to the page, where
  // jsdom keeps it on the button), and again after the reply starts.
  const presses = [
    [
      "a pointer click",
      (user: UserEvent, send: HTMLElement) => user.click(send),
    ],
    [
      "Enter",
      async (user: UserEvent, send: HTMLElement) => {
        act(() => send.focus());
        await user.keyboard("{Enter}");
      },
    ],
    [
      "Space",
      async (user: UserEvent, send: HTMLElement) => {
        act(() => send.focus());
        await user.keyboard("[Space]");
      },
    ],
  ] as const;

  test.each(presses)(
    "Send pressed with %s puts focus in the text field before it sends, and it stays there when the reply starts",
    async (_, press) => {
      const user = userEvent.setup();
      const { source, set } = renderComposer();
      let focusAtSend: Element | null = null;
      vi.mocked(source.actions.send).mockImplementation(() => {
        focusAtSend = document.activeElement;
      });
      await type("Model arrivals");
      await press(user, sendButton());
      expect(source.actions.send).toHaveBeenCalledExactlyOnceWith({
        text: "Model arrivals",
      });
      expect(focusAtSend).toBe(textField());
      expect(await readComposerText()).toBe("");
      expect(document.activeElement).toBe(textField());

      set(viewOf({ isRunning: true }));
      expect(screen.queryByRole("button", { name: "Send message" })).toBeNull();
      expect(document.activeElement).toBe(textField());
    },
  );

  test.each(presses)(
    "a takeover's Send pressed with %s puts focus in the text field before it acts, and it stays there when the reply starts",
    async (_, press) => {
      const user = userEvent.setup();
      let focusAtSubmit: Element | null = null;
      const onSubmit = vi.fn(() => {
        focusAtSubmit = document.activeElement;
      });
      const { source, set } = renderComposer(viewOf(), {
        takeover: { onSubmit, sendable: true, submitLabel: "Send answers" },
      });
      await press(user, screen.getByRole("button", { name: "Send answers" }));
      expect(onSubmit).toHaveBeenCalledOnce();
      expect(source.actions.send).not.toHaveBeenCalled();
      expect(focusAtSubmit).toBe(textField());
      expect(document.activeElement).toBe(textField());

      set(viewOf({ isRunning: true }));
      expect(screen.queryByRole("button", { name: "Send answers" })).toBeNull();
      expect(document.activeElement).toBe(textField());
    },
  );

  test("Enter in the text field keeps focus there when the reply starts", async () => {
    const { source, set } = renderComposer();
    await type("Model arrivals");
    await pressEnter();
    expect(source.actions.send).toHaveBeenCalledOnce();
    expect(document.activeElement).toBe(textField());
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

  test("a reply that starts by itself leaves focus and the caret on a thread card's button", async () => {
    const settable = source(viewOf(), {
      send: vi.fn(),
      stop: vi.fn(),
      respondToApproval: vi.fn(),
      retrySend: vi.fn(),
      dismissNotice: vi.fn(),
    });
    render(
      <ThreadRuntimeProvider source={settable}>
        <ThreadPrimitive.Root>
          <button type="button">Approve card</button>
          <Composer inputRef={createRef()} textEntry />
        </ThreadPrimitive.Root>
      </ThreadRuntimeProvider>,
    );
    const cardButton = screen.getByRole("button", { name: "Approve card" });
    act(() => cardButton.focus());
    // Async, as the editor writes its caret on the next microtask.
    await act(async () => settable.set(viewOf({ isRunning: true })));
    expect(stopButton()).not.toBeNull();
    expect(document.activeElement).toBe(cardButton);
    // In jsdom an editor that takes focus shows it by the caret alone.
    expect(
      textField().contains(document.getSelection()?.anchorNode ?? null),
    ).toBe(false);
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

  test("a host control's submit doesn't send the text", async () => {
    const { source } = renderComposer(viewOf(), {
      // oxlint-disable-next-line react/button-has-type -- The missing type is the case under test.
      control: <button aria-label="Host control">Host</button>,
    });
    await type("Unsent draft");
    fireEvent.click(screen.getByRole("button", { name: "Host control" }));
    expect(source.actions.send).not.toHaveBeenCalled();
    expect(await readComposerText()).toBe("Unsent draft");
  });

  test("a takeover's Send acts instead of sending the text", async () => {
    const onSubmit = vi.fn();
    const { source } = renderComposer(viewOf(), {
      takeover: { onSubmit, sendable: true, submitLabel: "Send answers" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send answers" }));
    await type("An answer");
    await pressEnter();
    expect(onSubmit).toHaveBeenCalledTimes(2);
    expect(source.actions.send).not.toHaveBeenCalled();
  });
});
