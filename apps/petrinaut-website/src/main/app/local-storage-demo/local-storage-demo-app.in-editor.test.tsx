/** @vitest-environment jsdom */

import { FlueApiError, type FlueClient } from "@flue/sdk";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { type ComponentProps, useEffect, useState } from "react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import { parsePetrinautUserMessageBody } from "@hashintel/brunch-agent";
import {
  brunchEvaluationConversationIdFrom,
  ordinaryConstructionConversationIdFrom,
} from "@hashintel/brunch-agent/client";
import {
  composerField,
  pressInComposer,
  replaceComposerText,
} from "@hashintel/brunch-agent/testing/composer-field";
import {
  InProcessLspWorker,
  NoopResizeObserver,
  preloadMonaco,
} from "@hashintel/brunch-agent/testing/petrinaut-jsdom";
import { conversationWordsKey } from "@hashintel/brunch-agent/ui";

import { assistantSelectionStorageKey } from "./assistant-selection";
import { LocalStorageDemoApp } from "./local-storage-demo-app";
import {
  saveNetInStorage,
  startEmptyNetInStorage,
} from "./use-local-storage-sdcpns";
import { voicePreferenceStorageKey } from "./voice-preference";
import { wordsPreferenceStorageKey } from "./words-preference";

import type { PetrinautProps } from "@hashintel/petrinaut/ui";

await vi.hoisted(async () => {
  const { installPetrinautDomShims } =
    await import("@hashintel/brunch-agent/testing/petrinaut-jsdom");
  installPetrinautDomShims();
});

const client = vi.hoisted(() => ({
  current: null as unknown,
  create: vi.fn(),
}));
vi.mock("@flue/sdk", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@flue/sdk")>()),
  createFlueClient: (
    options: Parameters<typeof import("@flue/sdk").createFlueClient>[0],
  ) => {
    client.create(options);
    return client.current;
  },
}));
vi.mock("./brunch-preview-config", () => ({
  resolveBrunchPreviewConfig: () => ({
    chatEndpoint: "/agents/petrinaut",
    isBrunchConfigured: true,
  }),
}));
vi.mock("./brunch-actor-key", () => ({
  getOrCreateBrunchActorKey: () => "prompt-test-owner",
}));
// The real editor, observed: the props the shell hands it.
const editorProps = vi.hoisted(() => ({
  current: null as PetrinautProps | null,
}));
vi.mock("@hashintel/petrinaut/ui", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@hashintel/petrinaut/ui")>();
  return {
    ...actual,
    Petrinaut: (props: ComponentProps<typeof actual.Petrinaut>) => {
      editorProps.current = props;
      return <actual.Petrinaut {...props} />;
    },
  };
});

beforeAll(preloadMonaco, 30_000);
// Keep the platform shims until the environment is disposed: the language
// server starts lazily and can finish loading after the editor unmounts.
afterEach(cleanup);

/**
 * The snapshot Flue's observation gives while the conversation is not stored:
 * one object, as the SDK keeps its snapshot until the observation changes.
 */
const absentObservation = { phase: "absent" } as const;

// The panel drops a definitely refused message, so tests that read the sent
// prompt on screen fail admission ambiguously instead.
const ambiguousAdmissionFailure = () =>
  new FlueApiError(503, "Prompt test admission unavailable");
// What the thread says under a message whose admission, repeated once under
// the same key, still went unconfirmed.
const ambiguousNotice = "May not have been sent";

/**
 * The messages a Flue client was asked to admit, each once: Brunch repeats a
 * send whose admission went unconfirmed once, under the same key and payload.
 */
type SendInput = Parameters<FlueClient["send"]>[0];
const sentMessages = (send: { mock: { calls: [SendInput][] } }) => {
  const byKey = new Map<string | undefined, SendInput[]>();
  for (const [input] of send.mock.calls) {
    byKey.set(input.idempotencyKey, [
      ...(byKey.get(input.idempotencyKey) ?? []),
      input,
    ]);
  }
  return [...byKey.values()].flatMap(([first, ...repeats]) => {
    expect(repeats.length).toBeLessThanOrEqual(1);
    for (const repeat of repeats) expect(repeat).toEqual(first);
    return first === undefined ? [] : [first];
  });
};

test("empty-canvas and composer text share one Brunch conversation and its budget while Voice is disabled", async () => {
  const entries = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    get length() {
      return entries.size;
    },
    clear: () => entries.clear(),
    getItem: (key: string) => entries.get(key) ?? null,
    key: (index: number) => [...entries.keys()][index] ?? null,
    removeItem: (key: string) => entries.delete(key),
    setItem: (key: string, value: string) => entries.set(key, value),
  } satisfies Storage);
  vi.stubGlobal("ResizeObserver", NoopResizeObserver);
  vi.stubGlobal("Worker", InProcessLspWorker);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ available: false })),
  );
  const { id: netId } = startEmptyNetInStorage(localStorage);
  localStorage.setItem(
    "petrinaut:plugin:website.walkthrough",
    JSON.stringify({ showOnInit: false }),
  );
  localStorage.setItem(assistantSelectionStorageKey, "brunch");
  localStorage.setItem("petrinaut-website:interview-budget-enabled", "true");
  localStorage.setItem("petrinaut-website:interview-budget", "quick");
  localStorage.setItem(wordsPreferenceStorageKey, "true");
  const conversationId = brunchEvaluationConversationIdFrom(
    ordinaryConstructionConversationIdFrom(netId),
  );
  localStorage.setItem(
    conversationWordsKey("prompt-test-owner", conversationId),
    JSON.stringify({
      version: 1,
      entries: [
        { id: "word-1", spelling: "RelayDesk", pronunciation: "relay desk" },
      ],
    }),
  );
  // Fail admission at the network boundary: no paid model call, and the
  // editor must surface the failure without duplicating the prompt. The
  // failure is ambiguous so the prompt stays on screen to be read.
  const send = vi.fn<FlueClient["send"]>(async () => {
    throw ambiguousAdmissionFailure();
  });
  client.current = {
    send,
    observe: () => ({
      close: vi.fn(),
      getSnapshot: () => absentObservation,
      refresh: vi.fn(),
      subscribe: () => () => undefined,
    }),
  };
  render(
    <LocalStorageDemoApp
      netId={netId}
      onOpenNet={() => {}}
      onSearchChange={() => {}}
      search={{}}
    />,
  );

  const prompt = await screen.findByRole("textbox", {
    name: "Describe the process you want to create",
  });
  fireEvent.change(prompt, { target: { value: "Model RelayDesk" } });
  await act(async () =>
    fireEvent.click(
      screen.getByRole("button", { name: "Send first AI assistant message" }),
    ),
  );
  await vi.waitFor(() => expect(sentMessages(send)).toHaveLength(1));
  const initialBody = parsePetrinautUserMessageBody(
    sentMessages(send)[0]?.message.body ?? "",
  );
  expect(initialBody).toMatchObject({
    kind: "contextual",
    userText: "Model RelayDesk",
    submissionContext: {
      interviewBudget: {
        level: "quick",
        questionCap: 3,
        asked: 0,
        remaining: 3,
      },
    },
  });
  expect(
    initialBody.kind === "contextual"
      ? initialBody.submissionContext?.words
      : undefined,
  ).toBeUndefined();
  expect(sentMessages(send)[0]?.initialData).toMatchObject({
    binding: { documentId: netId, conversationId },
  });
  expect(await screen.findByText(ambiguousNotice)).toBeTruthy();
  expect(screen.getByText("Model RelayDesk", { selector: "div" })).toBeTruthy();
  await act(async () =>
    fireEvent.click(screen.getByRole("button", { name: "Close AI assistant" })),
  );
  await act(async () =>
    fireEvent.click(screen.getByRole("button", { name: "Show AI assistant" })),
  );
  expect(sentMessages(send)).toHaveLength(1);
  expect(screen.getByText("Model RelayDesk", { selector: "div" })).toBeTruthy();

  await replaceComposerText(composerField(), "Add a queue");
  await pressInComposer(composerField(), "Enter", { code: "Enter" });
  await vi.waitFor(() => expect(sentMessages(send)).toHaveLength(2));
  expect(
    parsePetrinautUserMessageBody(sentMessages(send)[1]?.message.body ?? ""),
  ).toMatchObject({
    kind: "contextual",
    userText: "Add a queue",
    submissionContext:
      initialBody.kind === "contextual"
        ? initialBody.submissionContext
        : undefined,
  });
  expect(sentMessages(send)[1]?.initialData).toEqual(
    sentMessages(send)[0]?.initialData,
  );
  expect(client.create).toHaveBeenCalledOnce();
});

/**
 * A browser for the real shell: empty in-memory storage, the platform shims,
 * and a server whose `/api/voice/config` says whether it offers Voice. Any
 * other request fails, so nothing reaches a model or an audio service.
 */
const stubBrowser = ({ voice = false }: { voice?: boolean } = {}) => {
  const entries = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    get length() {
      return entries.size;
    },
    clear: () => entries.clear(),
    getItem: (key: string) => entries.get(key) ?? null,
    key: (index: number) => [...entries.keys()][index] ?? null,
    removeItem: (key: string) => entries.delete(key),
    setItem: (key: string, value: string) => entries.set(key, value),
  } satisfies Storage);
  vi.stubGlobal("ResizeObserver", NoopResizeObserver);
  vi.stubGlobal("Worker", InProcessLspWorker);
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: unknown) => {
      if (url !== "/api/voice/config") {
        throw new Error(`Unexpected fetch ${String(url)}`);
      }
      return Response.json(
        voice
          ? { available: true, connectionTimeoutMs: 10_000 }
          : { available: false },
      );
    }),
  );
  localStorage.setItem(
    "petrinaut:plugin:website.walkthrough",
    JSON.stringify({ showOnInit: false }),
  );
};

/** A Flue client that fails every message at admission, refusing it unless told otherwise. */
const refusingFlueClient = (
  failure: unknown = new FlueApiError(400, "Prompt test refusal"),
) => {
  client.create.mockClear();
  const send = vi.fn<FlueClient["send"]>(async () => {
    throw failure;
  });
  client.current = {
    send,
    observe: () => ({
      close: vi.fn(),
      getSnapshot: () => absentObservation,
      refresh: vi.fn(),
      subscribe: () => () => undefined,
    }),
  };
  return send;
};

const pluginIds = () =>
  editorProps.current?.plugins?.map(({ manifest }) => manifest.id) ?? [];

/** Opens a net in the mounted shell, as its route would. */
const openNet = { current: (_netId: string): void => {} };

/** The shell as its route mounts it, following its own requests to open another net. */
const Shell = ({ initialNetId }: { initialNetId: string }) => {
  const [netId, setNetId] = useState(initialNetId);
  useEffect(() => {
    openNet.current = setNetId;
  }, []);
  return (
    <LocalStorageDemoApp
      netId={netId}
      onOpenNet={setNetId}
      onSearchChange={() => {}}
      search={{}}
    />
  );
};

const sendFirstPrompt = async (text: string) => {
  fireEvent.change(
    await screen.findByRole("textbox", {
      name: "Describe the process you want to create",
    }),
    { target: { value: text } },
  );
  await act(async () =>
    fireEvent.click(
      screen.getByRole("button", { name: "Send first AI assistant message" }),
    ),
  );
};

const bindingOf = (send: ReturnType<typeof refusingFlueClient>, call: number) =>
  (sentMessages(send)[call]?.initialData as { binding?: unknown } | undefined)
    ?.binding;

test("a saved Brunch choice makes Brunch's plugin the editor's assistant, with Petrinaut AI beside it", async () => {
  stubBrowser();
  const { id: netId } = startEmptyNetInStorage(localStorage);
  localStorage.setItem(assistantSelectionStorageKey, "brunch");
  refusingFlueClient();
  render(<Shell initialNetId={netId} />);

  await screen.findByRole("textbox", {
    name: "Describe the process you want to create",
  });
  expect(pluginIds()).toEqual(
    expect.arrayContaining(["website.brunch", "website.petrinaut-ai"]),
  );
  expect(
    editorProps.current?.plugins?.find(
      ({ manifest }) => manifest.id === "website.brunch",
    )?.manifest,
  ).toMatchObject({ assistant: true, access: { document: "write" } });

  await act(async () =>
    fireEvent.click(screen.getByRole("button", { name: "Show AI assistant" })),
  );
  const panel = screen.getByRole("complementary", { name: "AI assistant" });
  // The website opts into its demo starters through the real hook and plugin.
  expect(panel.textContent).toContain("Supply chain");
  expect(panel.textContent).toContain("Epidemic");
  expect(panel.textContent).toContain("Surprise me");
  // Brunch's chat, with its Ledger beside the transcript, fills the panel.
  expect(within(panel).getByRole("tab", { name: /Ledger/u })).toBeTruthy();
  expect(
    within(panel).getByRole("textbox", { name: "Message AI assistant" }),
  ).toBeTruthy();
});

test("with Stock saved, Petrinaut AI is the assistant, and Brunch is listed without connecting", async () => {
  stubBrowser({ voice: true });
  const { id: netId } = startEmptyNetInStorage(localStorage);
  localStorage.setItem(assistantSelectionStorageKey, "stock");
  refusingFlueClient();
  render(<Shell initialNetId={netId} />);

  await screen.findByRole("textbox", {
    name: "Describe the process you want to create",
  });
  expect(pluginIds()).toEqual(
    expect.arrayContaining(["website.brunch", "website.petrinaut-ai"]),
  );
  expect(client.create).not.toHaveBeenCalled();
});

test("opening another net gives it its own Brunch conversation, without resending or showing the first net's messages", async () => {
  stubBrowser();
  const { id: firstNetId } = startEmptyNetInStorage(localStorage);
  const { id: secondNetId } = saveNetInStorage(localStorage, {
    petriNetDefinition: {
      places: [],
      transitions: [],
      types: [],
      parameters: [],
      differentialEquations: [],
    },
    title: "Second process",
  });
  localStorage.setItem(assistantSelectionStorageKey, "brunch");
  const send = refusingFlueClient(ambiguousAdmissionFailure());
  render(<Shell initialNetId={firstNetId} />);

  await sendFirstPrompt("Model the first queue");
  await vi.waitFor(() => expect(sentMessages(send)).toHaveLength(1));
  expect(bindingOf(send, 0)).toMatchObject({ documentId: firstNetId });
  expect(await screen.findByText(ambiguousNotice)).toBeTruthy();

  await act(async () => openNet.current(secondNetId));
  await vi.waitFor(() =>
    expect(editorProps.current?.title).toBe("Second process"),
  );
  // The shell shows its loading state while the next net's handle opens, so
  // the editor mounts afresh on it: panel closed, the empty-net prompt shown.
  await sendFirstPrompt("Model the second queue");
  await vi.waitFor(() => expect(sentMessages(send)).toHaveLength(2));
  expect(bindingOf(send, 1)).toMatchObject({ documentId: secondNetId });
  expect(
    screen.getByText("Model the second queue", { selector: "div" }),
  ).toBeTruthy();
  expect(
    screen.queryByText("Model the first queue", { selector: "div" }),
  ).toBeNull();

  await act(async () => openNet.current(firstNetId));
  await vi.waitFor(() =>
    expect(editorProps.current?.title).not.toBe("Second process"),
  );
  expect(
    screen.queryByText("Model the second queue", { selector: "div" }),
  ).toBeNull();
  expect(sentMessages(send)).toHaveLength(2);
  // One client per opened net: the first net's conversation again, not the
  // second's.
  const clientUrls = client.create.mock.calls.map(
    ([options]) => (options as { url: string }).url,
  );
  expect(clientUrls).toHaveLength(3);
  expect(clientUrls[2]).toBe(clientUrls[0]);
  expect(clientUrls[1]).not.toBe(clientUrls[0]);
});

test("switching to Petrinaut AI and back through the palette hands the panel over without resending Brunch's first prompt", async () => {
  stubBrowser();
  const { id: netId } = startEmptyNetInStorage(localStorage);
  localStorage.setItem(assistantSelectionStorageKey, "brunch");
  const send = refusingFlueClient(ambiguousAdmissionFailure());
  render(<Shell initialNetId={netId} />);
  await sendFirstPrompt("Model a queue");
  await vi.waitFor(() => expect(sentMessages(send)).toHaveLength(1));
  expect(await screen.findByText(ambiguousNotice)).toBeTruthy();
  // The unconfirmed send is the conversation's, shown in the panel with the
  // question it carries.
  const panel = () =>
    screen.getByRole("complementary", { hidden: true, name: "AI assistant" });
  expect(
    within(panel()).getByText("Model a queue", { selector: "div" }),
  ).toBeTruthy();

  const runPaletteCommand = async (label: string) => {
    fireEvent.keyDown(document.body, { key: "k", ctrlKey: true });
    const palette = await screen.findByRole("dialog", {
      name: "Command palette",
    });
    await act(async () => fireEvent.click(within(palette).getByText(label)));
  };

  await runPaletteCommand("Use Petrinaut AI as the AI assistant");
  await vi.waitFor(() =>
    expect(
      within(panel()).queryByText("Model a queue", { selector: "div" }),
    ).toBeNull(),
  );
  expect(within(panel()).queryByRole("tab", { name: /Ledger/u })).toBeNull();

  await runPaletteCommand("Use Brunch as the AI assistant");
  await vi.waitFor(() =>
    expect(within(panel()).getByRole("tab", { name: /Ledger/u })).toBeTruthy(),
  );
  expect(sentMessages(send)).toHaveLength(1);
});

test("does not offer Voice or fetch Voice capability on the mounted demo host even when preferences are on", async () => {
  stubBrowser({ voice: true });
  const { id: netId } = startEmptyNetInStorage(localStorage);
  localStorage.setItem(assistantSelectionStorageKey, "brunch");
  localStorage.setItem(voicePreferenceStorageKey, "true");
  localStorage.setItem(wordsPreferenceStorageKey, "true");
  refusingFlueClient();
  render(<Shell initialNetId={netId} />);

  await screen.findByRole("textbox", {
    name: "Describe the process you want to create",
  });
  await act(async () =>
    fireEvent.click(screen.getByRole("button", { name: "Show AI assistant" })),
  );
  const panel = screen.getByRole("complementary", { name: "AI assistant" });
  expect(
    within(panel).getByRole("textbox", { name: "Message AI assistant" }),
  ).toBeTruthy();
  expect(within(panel).queryByRole("button", { name: /voice/i })).toBeNull();
  expect(within(panel).queryByRole("tab", { name: /voice/i })).toBeNull();
  expect(within(panel).queryByRole("button", { name: /words/i })).toBeNull();
  expect(globalThis.fetch).not.toHaveBeenCalled();
});
