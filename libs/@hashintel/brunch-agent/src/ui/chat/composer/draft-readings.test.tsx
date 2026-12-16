/** @vitest-environment jsdom */
/**
 * The draft-readings plugin in the stock rich input, under the conversation
 * runtime: the host's callback is scripted, no request leaves the page.
 */
import { ComposerPrimitive, useAui } from "@assistant-ui/react";
import { LexicalComposerInput } from "@assistant-ui/react-lexical";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import {
  $getRoot,
  $getSelection,
  $isRangeSelection,
  $isTextNode,
  type LexicalEditor,
  UNDO_COMMAND,
} from "lexical";
import { useEffect } from "react";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  test,
  vi,
} from "vitest";

import { ConversationRuntimeProvider } from "../../conversation-runtime";
import {
  DraftReadingsPlugin,
  type DraftReadingsPluginProps,
  draftReadingsPauseMs,
} from "./draft-readings";

import type {
  ConversationSource,
  ConversationView,
} from "../../../client/conversation/conversation-view";
import type { HashDraftReadings } from "../../../hash/draft-readings";

const view: ConversationView = {
  messages: [],
  isRunning: false,
  stopPending: false,
  mayStop: false,
  calls: {},
  outOfDate: false,
  notice: undefined,
};

const queueId = "4f0c7c9e-0000-4000-8000-00000000a001";
const queueDirective = `:place[Queue]{name=${queueId}}`;

type Call = {
  readonly draft: string;
  readonly signal: AbortSignal;
  readonly answer: (readings: HashDraftReadings) => Promise<void>;
  readonly fail: (error: unknown) => Promise<void>;
};

/** The host's callback, answering each call only when the test says so. */
const scriptedHost = () => {
  const calls: Call[] = [];
  const request = vi.fn<DraftReadingsPluginProps["requestDraftReadings"]>(
    ({ draft }, signal) =>
      new Promise<HashDraftReadings>((resolve, reject) => {
        calls.push({
          draft,
          signal,
          answer: (readings) =>
            act(async () => {
              resolve(readings);
            }),
          fail: (error) =>
            act(async () => {
              reject(error);
            }),
        });
      }),
  );
  return { calls, request };
};

const editorRef: { current: LexicalEditor | null } = { current: null };
const draftRef: { read: () => string; setText: (text: string) => void } = {
  read: () => "",
  setText: () => {},
};

const Handles = () => {
  const [editor] = useLexicalComposerContext();
  const aui = useAui();
  useEffect(() => {
    editorRef.current = editor;
    draftRef.read = () => aui.composer().getState().text;
    draftRef.setText = (text) => aui.composer().setText(text);
  }, [editor, aui]);
  return null;
};

const Field = ({
  requestDraftReadings,
}: Pick<DraftReadingsPluginProps, "requestDraftReadings">) => (
  <ComposerPrimitive.Root>
    <LexicalComposerInput aria-label="Message AI assistant" submitMode="none">
      <Handles />
      <DraftReadingsPlugin requestDraftReadings={requestDraftReadings} />
    </LexicalComposerInput>
    <ComposerPrimitive.Send>Send</ComposerPrimitive.Send>
  </ComposerPrimitive.Root>
);

const mount = (
  requestDraftReadings: DraftReadingsPluginProps["requestDraftReadings"],
) => {
  const source: ConversationSource = {
    subscribe: () => () => {},
    getView: () => view,
    actions: {
      send: vi.fn(),
      stop: vi.fn(),
      respondToApproval: vi.fn(),
      retrySend: vi.fn(),
      dismissNotice: vi.fn(),
    },
  };
  const rendered = render(
    <ConversationRuntimeProvider source={source}>
      <Field requestDraftReadings={requestDraftReadings} />
    </ConversationRuntimeProvider>,
  );
  return {
    source,
    rerender: (next: DraftReadingsPluginProps["requestDraftReadings"]) =>
      rendered.rerender(
        <ConversationRuntimeProvider source={source}>
          <Field requestDraftReadings={next} />
        </ConversationRuntimeProvider>,
      ),
    unmount: rendered.unmount,
  };
};

const editor = () => {
  if (!editorRef.current) {
    throw new Error("The editor isn't mounted");
  }
  return editorRef.current;
};

/** Types at the end of the draft, through the editor's own text insertion. */
const type = async (text: string) => {
  await act(async () => {
    editor().update(
      () => {
        $getRoot().selectEnd();
        const selection = $getSelection();
        if ($isRangeSelection(selection)) {
          selection.insertText(text);
        }
      },
      { discrete: true },
    );
  });
};

const pause = (ms = draftReadingsPauseMs) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

const marks = () => screen.queryAllByRole("button", { name: /^Readings of/u });

const field = () =>
  screen.getByRole<HTMLElement>("textbox", { name: "Message AI assistant" });

const send = () =>
  act(async () => {
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
  });

const repairReadings: HashDraftReadings = {
  ambiguities: [
    {
      quote: "repair",
      readings: ["repair alone", "repair and recovery"],
    },
  ],
};

// jsdom lays nothing out: Lexical measures the caret of a focused editor,
// Ark measures the popover's anchor, and a pointer test sets the quote's box.
const rangeGeometry = {
  getBoundingClientRect: Object.getOwnPropertyDescriptor(
    Range.prototype,
    "getBoundingClientRect",
  ),
  getClientRects: Object.getOwnPropertyDescriptor(
    Range.prototype,
    "getClientRects",
  ),
};
const quoteBoxes: { current: DOMRect[] } = { current: [] };
beforeAll(() => {
  Range.prototype.getBoundingClientRect = () => new DOMRect();
  Range.prototype.getClientRects = () =>
    quoteBoxes.current as unknown as DOMRectList;
});
afterAll(() => {
  for (const [name, descriptor] of Object.entries(rangeGeometry)) {
    if (descriptor) {
      Object.defineProperty(Range.prototype, name, descriptor);
    } else {
      Reflect.deleteProperty(Range.prototype, name);
    }
  }
});

/**
 * jsdom has no CSS Custom Highlight API: a registry of the same shape, so a
 * test can read which ranges each highlight holds.
 */
class TestHighlight extends Set<Range> {}
const highlights = new Map<string, TestHighlight>();
const highlighted = (name: string) =>
  Array.from(highlights.get(name) ?? [], (range) => range.toString());

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  highlights.clear();
  vi.stubGlobal("Highlight", TestHighlight);
  vi.stubGlobal("CSS", { highlights });
  // Nor a ResizeObserver, which Ark's positioning watches the anchor with.
  vi.stubGlobal(
    "ResizeObserver",
    class {
      public disconnect() {}
      public observe() {}
      public unobserve() {}
    },
  );
  quoteBoxes.current = [];
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  editorRef.current = null;
});

/** Lets Ark's focus moves, which wait for the next frame, land. */
const nextFrame = () =>
  act(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => resolve());
      }),
  );

const readingsOf = (quote: string) =>
  screen.queryByRole("dialog", { name: `Readings of “${quote}”` });

/** Puts readings for "Does the repair take long?" on screen. */
const showRepairReadings = async () => {
  const host = scriptedHost();
  const mounted = mount(host.request);
  await type("Does the repair take long?");
  await pause();
  await host.calls[0]!.answer(repairReadings);
  return { host, ...mounted };
};

describe("DraftReadingsPlugin", () => {
  test("asks nothing for an untouched or blank draft", async () => {
    const host = scriptedHost();
    mount(host.request);
    await pause(2 * draftReadingsPauseMs);
    await type("   ");
    await pause(2 * draftReadingsPauseMs);
    expect(host.request).not.toHaveBeenCalled();
  });

  test("asks once about the draft alone after a 500 ms pause", async () => {
    const host = scriptedHost();
    mount(host.request);
    await type("Does the rep");
    await pause(draftReadingsPauseMs - 1);
    await type("air take long?");
    await pause(draftReadingsPauseMs - 1);
    expect(host.request).not.toHaveBeenCalled();
    await pause(1);
    expect(host.request).toHaveBeenCalledOnce();
    expect(host.request.mock.calls[0]?.[0]).toEqual({
      draft: "Does the repair take long?",
    });
    expect(host.calls[0]?.signal.aborted).toBe(false);
  });

  test("highlights the quote once answered, and nothing before", async () => {
    const host = scriptedHost();
    mount(host.request);
    await type("Does the repair take long?");
    await pause();
    expect(marks()).toHaveLength(0);
    expect(highlights.size).toBe(0);
    await host.calls[0]!.answer(repairReadings);
    expect(marks().map((mark) => mark.textContent)).toEqual([
      "Readings of “repair”",
    ]);
    expect(highlighted("brunch-draft-reading")).toEqual(["repair"]);
  });

  test("Send without a choice sends the typed draft and drops the readings", async () => {
    const { host, source } = await showRepairReadings();
    await send();
    expect(source.actions.send).toHaveBeenCalledExactlyOnceWith({
      text: "Does the repair take long?",
    });
    expect(marks()).toHaveLength(0);
    expect(highlights.size).toBe(0);
    await pause(2 * draftReadingsPauseMs);
    expect(host.request).toHaveBeenCalledOnce();
  });

  test("Send isn't held by a pending request, which it cancels", async () => {
    const host = scriptedHost();
    const { source } = mount(host.request);
    await type("Does the repair take long?");
    await pause();
    await send();
    expect(source.actions.send).toHaveBeenCalledOnce();
    expect(host.calls[0]?.signal.aborted).toBe(true);
    // Its answer arrives after the clear and offers nothing.
    await host.calls[0]!.answer(repairReadings);
    expect(marks()).toHaveLength(0);
  });

  test("a change cancels the request; its late answer never marks the new draft", async () => {
    const host = scriptedHost();
    mount(host.request);
    await type("Does the repair take long?");
    await pause();
    await type(" And the repair crew?");
    expect(host.calls[0]?.signal.aborted).toBe(true);
    await pause();
    expect(host.calls).toHaveLength(2);
    // The first draft's answer comes after the second pause.
    await host.calls[0]!.answer(repairReadings);
    expect(marks()).toHaveLength(0);
    await host.calls[1]!.answer({
      ambiguities: [{ quote: "crew", readings: ["crew a", "crew b"] }],
    });
    expect(highlighted("brunch-draft-reading")).toEqual(["crew"]);
    // Typing again drops them.
    await type("!");
    expect(marks()).toHaveLength(0);
    expect(highlights.size).toBe(0);
  });

  /** Types "!" and takes it back, so the draft is "A" again after "B". */
  const typeAndTakeBack = async () => {
    await type("!");
    await act(async () => {
      editor().update(
        () => {
          const last = $getRoot().getLastDescendant();
          if ($isTextNode(last)) {
            last.spliceText(last.getTextContentSize() - 1, 1, "", true);
          }
        },
        { discrete: true },
      );
    });
    expect(draftRef.read()).toBe("Does the repair take long?");
  };

  test("A→B→A: a pending answer for A stays unused", async () => {
    const host = scriptedHost();
    mount(host.request);
    await type("Does the repair take long?");
    await pause();
    await typeAndTakeBack();
    expect(host.calls[0]?.signal.aborted).toBe(true);
    await host.calls[0]!.answer(repairReadings);
    expect(marks()).toHaveLength(0);
    // A's own pause asks again, and that answer shows.
    await pause();
    expect(host.calls).toHaveLength(2);
    await host.calls[1]!.answer(repairReadings);
    expect(marks()).toHaveLength(1);
  });

  test("A→B→A: readings shown for A don't come back with A", async () => {
    const { host } = await showRepairReadings();
    expect(marks()).toHaveLength(1);
    await typeAndTakeBack();
    expect(marks()).toHaveLength(0);
    expect(highlights.size).toBe(0);
    await pause(draftReadingsPauseMs - 1);
    expect(marks()).toHaveLength(0);
    await pause(1);
    expect(host.calls).toHaveLength(2);
  });

  test("a new host drops the readings shown and asks again", async () => {
    const { rerender } = await showRepairReadings();
    expect(marks()).toHaveLength(1);
    const next = scriptedHost();
    rerender(next.request);
    expect(marks()).toHaveLength(0);
    expect(highlights.size).toBe(0);
    await pause();
    expect(next.calls.map((call) => call.draft)).toEqual([
      "Does the repair take long?",
    ]);
  });

  test("a new host or unmounting cancels the request in flight", async () => {
    const first = scriptedHost();
    const { rerender, unmount } = mount(first.request);
    await type("Does the repair take long?");
    await pause();
    const second = scriptedHost();
    rerender(second.request);
    expect(first.calls[0]?.signal.aborted).toBe(true);
    await first.calls[0]!.answer(repairReadings);
    expect(marks()).toHaveLength(0);
    await pause();
    expect(second.calls).toHaveLength(1);
    unmount();
    expect(second.calls[0]?.signal.aborted).toBe(true);
  });

  test("a failed request offers nothing, and typing and Send go on", async () => {
    const host = scriptedHost();
    const { source } = mount(host.request);
    await type("Does the repair take long?");
    await pause();
    await host.calls[0]!.fail(new Error("429"));
    expect(marks()).toHaveLength(0);
    await type(" Now?");
    await send();
    expect(source.actions.send).toHaveBeenCalledExactlyOnceWith({
      text: "Does the repair take long? Now?",
    });
  });

  test("marks no reference, repeated, missing or overlapping quote; a choice keeps the reference", async () => {
    const host = scriptedHost();
    mount(host.request);
    await act(async () => {
      draftRef.setText(
        `The queue at ${queueDirective} needs repair and repair`,
      );
    });
    await type(" crew time");
    await pause();
    expect(host.calls[0]?.draft).toBe(
      `The queue at ${queueDirective} needs repair and repair crew time`,
    );
    await host.calls[0]!.answer({
      ambiguities: [
        // Only inside the reference's directive.
        { quote: "Queue", readings: ["a", "b"] },
        // Twice in the words.
        { quote: "repair", readings: ["a", "b"] },
        // Nowhere.
        { quote: "buffer", readings: ["a", "b"] },
        // Overlapping each other.
        { quote: "repair crew", readings: ["a", "b"] },
        { quote: "crew time", readings: ["a", "b"] },
        { quote: "queue", readings: ["the waiting line", "the Queue place"] },
      ],
    });
    expect(marks().map((mark) => mark.textContent)).toEqual([
      "Readings of “queue”",
    ]);

    // By keyboard: the trigger shows its quote, and opens on Enter.
    const [trigger] = marks();
    await act(async () => {
      trigger!.focus();
    });
    expect(highlighted("brunch-draft-reading-active")).toEqual(["queue"]);
    expect(readingsOf("queue")).toBeNull();
    // Enter on a focused button is the browser's click.
    await act(async () => {
      fireEvent.click(trigger!);
    });
    await nextFrame();
    const readings = readingsOf("queue");
    // Focus moves into the readings (jsdom finds no tabbable button to pick).
    expect(readings?.contains(document.activeElement)).toBe(true);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "the Queue place" }));
    });

    expect(draftRef.read()).toBe(
      `The the Queue place at ${queueDirective} needs repair and repair crew time`,
    );
    expect(readingsOf("queue")).toBeNull();
    expect(marks()).toHaveLength(0);
    expect(highlights.size).toBe(0);
    await nextFrame();
    expect(field().contains(document.activeElement)).toBe(true);
  });

  test("a choice is an edit: it drops the other readings and the next pause asks afresh", async () => {
    const host = scriptedHost();
    const { source } = mount(host.request);
    await act(async () => {
      draftRef.setText("Does the repair\ninclude recovery?");
    });
    await pause();
    await host.calls[0]!.answer({
      ambiguities: [
        { quote: "repair", readings: ["repair alone", "repair and recovery"] },
        { quote: "recovery", readings: ["restart", "full recovery"] },
      ],
    });
    expect(highlighted("brunch-draft-reading")).toEqual(["repair", "recovery"]);
    await act(async () => {
      fireEvent.click(marks()[0]!);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "repair alone" }));
    });
    expect(draftRef.read()).toBe("Does the repair alone\ninclude recovery?");
    expect(marks()).toHaveLength(0);
    await pause();
    expect(host.calls.map((call) => call.draft)).toEqual([
      "Does the repair\ninclude recovery?",
      "Does the repair alone\ninclude recovery?",
    ]);

    await act(async () => {
      editor().dispatchCommand(UNDO_COMMAND, undefined);
    });
    expect(draftRef.read()).toBe("Does the repair\ninclude recovery?");
    expect(host.calls[1]?.signal.aborted).toBe(true);

    await send();
    expect(source.actions.send).toHaveBeenCalledExactlyOnceWith({
      text: "Does the repair\ninclude recovery?",
    });
  });

  test("a chosen reading is sent as written", async () => {
    const { source } = await showRepairReadings();
    await act(async () => {
      fireEvent.click(marks()[0]!);
    });
    await act(async () => {
      fireEvent.click(
        screen.getByRole("button", { name: "repair and recovery" }),
      );
    });
    await send();
    expect(source.actions.send).toHaveBeenCalledExactlyOnceWith({
      text: "Does the repair and recovery take long?",
    });
  });

  test("Escape closes the readings and gives focus back to the trigger", async () => {
    await showRepairReadings();
    const [trigger] = marks();
    await act(async () => {
      trigger!.focus();
    });
    await act(async () => {
      fireEvent.click(trigger!);
    });
    await nextFrame();
    expect(readingsOf("repair")?.contains(document.activeElement)).toBe(true);
    await act(async () => {
      fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    });
    await nextFrame();
    expect(readingsOf("repair")).toBeNull();
    expect(document.activeElement).toBe(trigger);
    expect(draftRef.read()).toBe("Does the repair take long?");
  });

  test("leaves another editor's highlighted ranges in place", async () => {
    const other = new Range();
    highlights.set("brunch-draft-reading", new TestHighlight([other]));
    const { host } = await showRepairReadings();
    expect(highlights.get("brunch-draft-reading")?.size).toBe(2);
    await type("!");
    expect(Array.from(highlights.get("brunch-draft-reading") ?? [])).toEqual([
      other,
    ]);
    expect(host.calls).toHaveLength(1);
  });

  test("without the CSS Custom Highlight API, the readings are still offered", async () => {
    vi.stubGlobal("Highlight", undefined);
    await showRepairReadings();
    expect(marks()).toHaveLength(1);
    expect(highlights.size).toBe(0);
    await act(async () => {
      fireEvent.click(marks()[0]!);
    });
    await nextFrame();
    expect(readingsOf("repair")).not.toBeNull();
  });
});

describe("DraftReadingsPlugin under a pointer", () => {
  test("resting on the quote opens its readings without moving focus", async () => {
    await showRepairReadings();
    quoteBoxes.current = [new DOMRect(40, 10, 50, 18)];
    await act(async () => {
      field().focus();
    });
    await act(async () => {
      fireEvent.mouseMove(field(), { clientX: 5, clientY: 5 });
    });
    expect(readingsOf("repair")).toBeNull();
    await act(async () => {
      fireEvent.mouseMove(field(), { clientX: 60, clientY: 20 });
    });
    await nextFrame();
    expect(readingsOf("repair")).not.toBeNull();
    expect(highlighted("brunch-draft-reading-active")).toEqual(["repair"]);
    expect(field().contains(document.activeElement)).toBe(true);

    // The pointer travels off the word; the readings stay for it.
    await act(async () => {
      fireEvent.mouseMove(field(), { clientX: 5, clientY: 5 });
    });
    await pause(1000);
    expect(readingsOf("repair")).not.toBeNull();

    // A pointer choice keeps focus in the editor.
    const reading = screen.getByRole("button", { name: "repair alone" });
    const pressed = fireEvent.mouseDown(reading);
    expect(pressed).toBe(false);
    await act(async () => {
      fireEvent.click(reading);
    });
    expect(draftRef.read()).toBe("Does the repair alone take long?");
    expect(field().contains(document.activeElement)).toBe(true);
  });
});
