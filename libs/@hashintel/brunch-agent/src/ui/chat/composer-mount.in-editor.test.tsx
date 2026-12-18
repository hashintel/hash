/** @vitest-environment jsdom */
/**
 * The rich composer mounted in Brunch's chat in the editor's real panel: the
 * net open in the editor feeds `$`, the host's callbacks feed `#` and the
 * draft's readings, and a chosen reference reaches the transport as the
 * directive the composer wrote, then reads as its name in the thread.
 */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { useState, useSyncExternalStore } from "react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import { brunchTools } from "@hashintel/brunch-agent";
import { createJsonDocHandle } from "@hashintel/petrinaut-core";
import { Petrinaut } from "@hashintel/petrinaut/ui";
import {
  definePetrinautPlugin,
  type PetrinautPlugin,
  type PluginHook,
} from "@hashintel/petrinaut/ui/plugin";

import {
  InProcessLspWorker,
  NoopResizeObserver,
  preloadLanguageServer,
} from "../testing/petrinaut-jsdom";
import { AiAssistantPanel } from "./ai-assistant-panel";

import type {
  PetrinautAiMessage,
  PetrinautAiTransport,
} from "./ai-assistant-panel";
import type { RequestDraftReadings } from "./composer/draft-readings";
import type { EntityLookup } from "./composer/rich-text-field";
import type { PetrinautAiAssistant } from "./petrinaut";
import type { TriggerItem } from "@assistant-ui/react";
import type { UIMessageChunk } from "ai";

await vi.hoisted(async () => {
  const { installPetrinautDomShims } =
    await import("../testing/petrinaut-jsdom");
  installPetrinautDomShims();
});

beforeAll(async () => {
  vi.stubGlobal("ResizeObserver", NoopResizeObserver);
  vi.stubGlobal("Worker", InProcessLspWorker);
  await preloadLanguageServer();
}, 30_000);

// jsdom lays nothing out: the editor measures its caret to keep it in view.
Range.prototype.getBoundingClientRect = () => new DOMRect();
Range.prototype.getClientRects = () =>
  ({
    length: 0,
    item: () => null,
    [Symbol.iterator]: [][Symbol.iterator],
  }) as unknown as DOMRectList;

afterEach(cleanup);

// The place's stored id: a Petrinaut id, not its name.
const queueId = "4f0c7c9e-0000-4000-8000-00000000a001";
const queueDirective = `:place[Queue]{name=${queueId}}`;
const quickSync: TriggerItem = {
  id: "web-1~entity-1",
  type: "entity",
  label: "Quick Sync",
};
const quickSyncDirective = ":entity[Quick Sync]{name=web-1~entity-1}";

const net = {
  places: [
    {
      id: queueId,
      name: "Queue",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
  ],
  transitions: [],
};

const streamChunks = (chunks: UIMessageChunk[]) =>
  new ReadableStream<UIMessageChunk>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });

const textReply = (id: string, text: string): UIMessageChunk[] => [
  { type: "start" },
  { type: "start-step" },
  { type: "text-start", id },
  { type: "text-delta", id, delta: text },
  { type: "text-end", id },
  { type: "finish-step" },
  { type: "finish" },
];

/** A reply that asks one question with two options, for the answer dock. */
const questionReply = (id: string): UIMessageChunk[] => [
  { type: "start" },
  { type: "start-step" },
  {
    type: "tool-input-available",
    providerExecuted: true,
    toolCallId: id,
    toolName: brunchTools.offerAnswers,
    input: {
      questions: [
        {
          kind: "choose",
          label: "Arrivals",
          text: "How do jobs arrive?",
          options: [{ label: "In batches" }, { label: "One at a time" }],
        },
      ],
    },
  },
  {
    type: "tool-output-available",
    providerExecuted: true,
    toolCallId: id,
    output: { offered: 1 },
  },
  { type: "finish-step" },
  { type: "finish" },
];

/**
 * A transport that answers each request with the next of `replies`; a
 * missing reply streams until the test ends, so the chat stays running.
 */
const transportOf = (replies: UIMessageChunk[][]) => {
  const requests: PetrinautAiMessage[][] = [];
  const transport: PetrinautAiTransport = {
    reconnectToStream: () => Promise.resolve(null),
    sendMessages: ({ messages }) => {
      requests.push(structuredClone(messages));
      const reply = replies[requests.length - 1];
      return Promise.resolve(
        reply === undefined
          ? new ReadableStream<UIMessageChunk>({
              start(controller) {
                controller.enqueue({ type: "start" });
                controller.enqueue({ type: "start-step" });
              },
            })
          : streamChunks(reply),
      );
    },
  };
  return { transport, requests };
};

const userTexts = (messages: PetrinautAiMessage[] | undefined) =>
  (messages ?? [])
    .filter(({ role }) => role === "user")
    .flatMap(({ parts }) =>
      parts.flatMap((part) => (part.type === "text" ? [part.text] : [])),
    );

/** A host's `#` lookup answered by hand, one request at a time. */
const scriptedLookup = () => {
  const requests: {
    query: string;
    signal: AbortSignal;
    answer: (items: readonly TriggerItem[]) => Promise<void>;
  }[] = [];
  const lookup = vi.fn<EntityLookup>(
    (query, signal) =>
      new Promise((resolve, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason));
        requests.push({
          query,
          signal,
          answer: (items) =>
            act(async () => {
              resolve(items);
            }),
        });
      }),
  );
  return { lookup, requests };
};

/** The assistant the test plugin shows, replaceable as a host replaces it. */
const assistantStore = (initial: PetrinautAiAssistant) => {
  let current = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    set: (next: PetrinautAiAssistant) => {
      current = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
};

const ChatTestPlugin = definePetrinautPlugin({
  id: "test.brunch-chat",
  name: "Brunch chat test",
  description: "Renders Brunch's chat as its assistant content.",
  author: "HASH",
  access: { document: "write", experiments: "write", editor: "write" },
  assistant: true,
});

const chatPlugin = (
  store: ReturnType<typeof assistantStore>,
): PetrinautPlugin => {
  const useChatPlugin: PluginHook<typeof ChatTestPlugin> = (api) => {
    const assistant = useSyncExternalStore(store.subscribe, store.get);
    const [promptText, setPromptText] = useState<string | null>(null);
    return {
      assistant: {
        content: (
          <AiAssistantPanel
            aiAssistant={assistant}
            api={api}
            initialMessage={promptText}
            onInitialMessageConsumed={() => setPromptText(null)}
          />
        ),
        onPrompt: setPromptText,
      },
    };
  };
  return ChatTestPlugin(useChatPlugin);
};

/** Renders the editor with Brunch's chat open, its field focused by the panel. */
const renderChat = async (assistant: PetrinautAiAssistant) => {
  const store = assistantStore(assistant);
  render(
    <Petrinaut
      handle={createJsonDocHandle({ initial: net })}
      plugins={[chatPlugin(store)]}
    />,
  );
  fireEvent.click(
    await screen.findByRole("button", { name: "Show AI assistant" }),
  );
  const panel = screen.getByRole("complementary", { name: "AI assistant" });
  const field = within(panel).getByRole<HTMLElement>("textbox", {
    name: "Message AI assistant",
  });
  await waitFor(() => expect(document.activeElement).toBe(field));
  return { store, panel, field };
};

/** Types at the caret as a browser without `beforeinput` (jsdom) does. */
const type = async (field: HTMLElement, text: string) => {
  for (const character of text) {
    // oxlint-disable-next-line no-await-in-loop
    await act(async () => {
      const selection = document.getSelection();
      const caret = selection?.anchorNode;
      if (selection && caret instanceof Text && field.contains(caret)) {
        const offset = selection.anchorOffset;
        caret.insertData(offset, character);
        selection.collapse(caret, offset + character.length);
      }
      fireEvent.input(field, { data: character, inputType: "insertText" });
    });
  }
};

/** Presses a key in the field; true when its default action was prevented. */
const press = async (
  field: HTMLElement,
  key: string,
  init: KeyboardEventInit = {},
) => {
  let prevented = false;
  await act(async () => {
    prevented = !fireEvent.keyDown(field, { key, ...init });
  });
  return prevented;
};

/** The composer's open reference list, if any; the editor has lists of its own. */
const referenceList = () =>
  screen.queryByRole("listbox", { name: "Net elements" }) ??
  screen.queryByRole("listbox", { name: "Entities" });

/** What the composer's open reference list offers. */
const options = () => {
  const list = referenceList();
  return list === null
    ? []
    : within(list)
        .queryAllByRole("option")
        .map((option) => option.textContent);
};

test("$ offers the open net's elements; the pick reaches the transport as its directive and reads as its name in the thread", async () => {
  const { transport, requests } = transportOf([textReply("r1", "Noted.")]);
  const { field, panel } = await renderChat({ transport });

  await type(field, "Why is $Qu");
  await waitFor(() => expect(options()).toEqual(["Queueplace"]));
  await press(field, "Enter");
  expect(requests).toHaveLength(0);
  expect(field.querySelector("[data-reference-chip]")?.textContent).toBe(
    "Queue",
  );
  // A pick ends with a space, as upstream's trigger writes it.
  await type(field, "slow?");
  await press(field, "Enter");

  await screen.findByText("Noted.", {}, { timeout: 4_000 });
  expect(userTexts(requests[0])).toEqual([`Why is ${queueDirective} slow?`]);
  const bubble = panel.querySelector<HTMLElement>("[data-user-bubble]");
  expect(bubble?.textContent).toBe("Why is Queue slow?");
  expect(bubble?.querySelector('[data-reference="place"]')?.textContent).toBe(
    "Queue",
  );
});

test("# asks the host for what follows it, offers only the current query's answer, and sends the entity's full id", async () => {
  const { lookup, requests: lookups } = scriptedLookup();
  const { transport, requests } = transportOf([textReply("r1", "Noted.")]);
  const { field, panel } = await renderChat({
    transport,
    lookupEntities: lookup,
  });

  await type(field, "#");
  await waitFor(() => expect(lookups.map(({ query }) => query)).toEqual([""]));
  await type(field, "Q");
  await waitFor(() =>
    expect(lookups.map(({ query }) => query)).toEqual(["", "Q"]),
  );
  expect(lookups[0]?.signal.aborted).toBe(true);
  // The bare `#` answer arrives late: nothing of it is offered.
  await lookups[0]?.answer([
    { id: "web-1~stale", type: "entity", label: "Stale" },
  ]);
  expect(options()).toEqual([]);
  await lookups[1]?.answer([quickSync]);
  await waitFor(() => expect(options()).toEqual(["Quick Syncentity"]));
  await press(field, "Enter");
  await press(field, "Enter");

  await screen.findByText("Noted.", {}, { timeout: 4_000 });
  expect(userTexts(requests[0])).toEqual([quickSyncDirective]);
  expect(
    panel.querySelector('[data-user-bubble] [data-reference="entity"]')
      ?.textContent,
  ).toBe("Quick Sync");
});

test("a host's replaced lookup cancels the pending request, and its answer is never offered", async () => {
  const first = scriptedLookup();
  const second = scriptedLookup();
  const { transport } = transportOf([]);
  const { field, store } = await renderChat({
    transport,
    lookupEntities: first.lookup,
  });

  await type(field, "#Qu");
  await waitFor(() => expect(first.requests.at(-1)?.query).toBe("Qu"));
  act(() => store.set({ transport, lookupEntities: second.lookup }));
  await waitFor(() => expect(second.requests.at(-1)?.query).toBe("Qu"));
  expect(first.requests.every(({ signal }) => signal.aborted)).toBe(true);
  await first.requests.at(-1)?.answer([quickSync]);
  expect(options()).toEqual([]);
  await second.requests
    .at(-1)
    ?.answer([{ id: "web-2~entity-9", type: "entity", label: "Quick Max" }]);
  await waitFor(() => expect(options()).toEqual(["Quick Maxentity"]));
});

test("without the host's callbacks, # is plain text and no draft is asked about", async () => {
  const { transport, requests } = transportOf([textReply("r1", "Noted.")]);
  const { field } = await renderChat({ transport });

  await type(field, "Step #3");
  expect(referenceList()).toBeNull();
  await press(field, "Enter");
  await screen.findByText("Noted.", {}, { timeout: 4_000 });
  expect(userTexts(requests[0])).toEqual(["Step #3"]);
});

test("a paused draft is asked about through the host's callback", async () => {
  const requestDraftReadings = vi.fn<RequestDraftReadings>(() =>
    Promise.resolve({ ambiguities: [] }),
  );
  const { transport } = transportOf([]);
  const { field } = await renderChat({ transport, requestDraftReadings });

  await type(field, "Model the queue");
  await waitFor(
    () =>
      expect(requestDraftReadings).toHaveBeenCalledWith(
        { draft: "Model the queue" },
        expect.any(AbortSignal),
      ),
    { timeout: 2_000 },
  );
});

test("while a reply runs, Enter sends nothing and adds no line, picks from an open popover, and Shift+Enter and IME keep theirs", async () => {
  const { transport, requests } = transportOf([]);
  const { field } = await renderChat({ transport });

  await type(field, "First");
  await press(field, "Enter");
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Stop AI response" }),
    ).toBeTruthy(),
  );
  expect(requests).toHaveLength(1);

  await type(field, "Next");
  expect(await press(field, "Enter")).toBe(true);
  expect(field.textContent).toBe("Next");
  act(() => {
    fireEvent.compositionStart(field);
  });
  await press(field, "Enter", { isComposing: true, keyCode: 229 });
  act(() => {
    fireEvent.compositionEnd(field);
  });
  expect(field.querySelector("br")).toBeNull();
  await press(field, "Enter", { shiftKey: true });
  expect(field.querySelector("br")).not.toBeNull();

  await type(field, "$Qu");
  await waitFor(() => expect(options()).toEqual(["Queueplace"]));
  await press(field, "Enter");
  expect(field.querySelector("[data-reference-chip]")?.textContent).toBe(
    "Queue",
  );
  expect(requests).toHaveLength(1);
});

test("an answer-dock option writes the composer and puts the caret after it", async () => {
  const { transport } = transportOf([questionReply("q1")]);
  const { field, panel } = await renderChat({ transport });

  await type(field, "Ask me");
  await press(field, "Enter");
  const option = await within(panel).findByRole(
    "button",
    { name: /In batches/ },
    { timeout: 4_000 },
  );
  fireEvent.click(option);
  await waitFor(() => expect(field.textContent).toBe("In batches"));
  expect(document.activeElement).toBe(field);
  const selection = document.getSelection();
  expect(selection?.isCollapsed).toBe(true);
  expect(selection?.anchorNode?.textContent).toBe("In batches");
  expect(selection?.anchorOffset).toBe("In batches".length);
});
