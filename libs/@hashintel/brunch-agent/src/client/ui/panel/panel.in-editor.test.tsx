/** @vitest-environment jsdom */
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import { brunchTools } from "@hashintel/brunch-agent";
import { createJsonDocHandle, toPetrinautId } from "@hashintel/petrinaut-core";

import {
  composerField,
  replaceComposerText,
} from "../../../testing/composer-field";
import {
  InProcessLspWorker,
  NoopResizeObserver,
  preloadLanguageServer,
} from "../../../testing/petrinaut-jsdom";
import { definePetrinautAiAutomaticTool } from "../../tools/ai-automatic-tool";
import {
  openBrunch,
  pendingCall,
  renderBrunchPage,
  reply,
  sentBody,
  sentMessageId,
  settle,
  userTurn,
  type BrunchPage,
} from "../testing/render-brunch-page";

import type { PetrinautAiAutomaticTool } from "../../tools/ai-automatic-tool";

const server = await vi.hoisted(async () => {
  const { installPetrinautDomShims } =
    await import("../../../testing/petrinaut-jsdom");
  installPetrinautDomShims();
  const { createFakeFlueServer } = await import("../testing/fake-flue-server");
  return createFakeFlueServer();
});
vi.mock("@flue/sdk", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@flue/sdk")>()),
  createFlueClient: (options: { url: string; fetch?: typeof fetch }) =>
    server.createFlueClient(options),
}));

// Kept until the environment is disposed: the language server starts lazily.
beforeAll(async () => {
  vi.stubGlobal("ResizeObserver", NoopResizeObserver);
  vi.stubGlobal("Worker", InProcessLspWorker);
  await preloadLanguageServer();
}, 30_000);

afterEach(() => {
  cleanup();
  server.reset();
  localStorage.clear();
});

const place = (id: string, name: string, x = 0) => ({
  id,
  name,
  colorId: null,
  dynamicsEnabled: false,
  x,
  y: 0,
});

/** Sends `text` from the composer and waits for Flue to have it. */
const sendTyped = async (text: string) => {
  const before = server.sends.length;
  await replaceComposerText(composerField(), text);
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(server.sends).toHaveLength(before + 1));
  return sentMessageId(server, before);
};

/** Sends `text`, then publishes its running reply waiting on `calls`, each issued to this page. */
const sendIssuing = async (
  page: BrunchPage,
  text: string,
  calls: readonly { toolCallId: string; toolName: string; input?: unknown }[],
) => {
  const messageId = await sendTyped(text);
  for (const { toolCallId, toolName, input } of calls) {
    page.issue(toolCallId, toolName, input ?? {});
  }
  const messages = [
    userTurn(messageId, "submission-1", text),
    reply(
      "reply-1",
      "submission-1",
      calls.map(({ toolCallId, toolName, input }) =>
        pendingCall(toolCallId, toolName, input ?? {}),
      ),
    ),
  ];
  await page.publish({ messages, settlements: [] });
  return messages;
};

/** Every claim (`GET`) of call `toolCallId` the page made. */
const claimsOf = (page: BrunchPage, toolCallId: string) =>
  page.browser.requests.filter(
    (request) =>
      request.startsWith("GET ") &&
      request.endsWith(`/browser-calls/${toolCallId}`),
  );

test("sends the empty-net prompt once through the chat's composer path in the editor's panel", async () => {
  renderBrunchPage({ server });

  fireEvent.change(
    await screen.findByRole("textbox", {
      name: "Describe the process you want to create",
    }),
    { target: { value: "A queue" } },
  );
  fireEvent.click(
    screen.getByRole("button", { name: "Send first AI assistant message" }),
  );

  await waitFor(() => expect(server.sends).toHaveLength(1));
  await settle();
  expect(server.sends).toHaveLength(1);
  expect(JSON.stringify(server.sends[0]?.message)).toContain("A queue");
  const panel = screen.getByRole("complementary", { name: "AI assistant" });
  // The chat fills the editor's own panel: its title bar and composer.
  expect(
    within(panel).getByRole("textbox", { name: "Message AI assistant" }),
  ).toBeTruthy();
  expect(
    within(panel).getByRole("button", { name: "Close AI assistant" }),
  ).toBeTruthy();
});

test("shows the editor's selection on the composer and sends it with the message", async () => {
  const page = renderBrunchPage({
    server,
    initial: { places: [place("queue", "Queue")], transitions: [] },
  });
  await openBrunch();
  await page.conversationUrl();
  expect(screen.queryByText(/Asking about/)).toBeNull();

  await page.navigate((current) => ({
    ...current,
    selection: [{ type: "place", id: toPetrinautId("queue") }],
  }));
  expect(await screen.findByText("Asking about place: Queue")).toBeTruthy();
  const firstId = await sendTyped("Why is this here?");
  // The editor selects the ID the document stores, which Brunch's net reads
  // also return.
  expect(sentBody(server, 0)).toMatchObject({
    kind: "contextual",
    userText: "Why is this here?",
    submissionContext: {
      selection: [{ type: "place", id: toPetrinautId("queue") }],
    },
  });

  await page.publish({
    messages: [
      userTurn(firstId, "submission-1", "Why is this here?"),
      reply("reply-1", "submission-1", [
        { type: "text", text: "It holds work.", state: "done" },
      ]),
    ],
    settlements: [{ submissionId: "submission-1", outcome: "completed" }],
  });
  await screen.findByText("It holds work.");

  // Clearing the chip clears the editor's selection, and the next send
  // carries none.
  fireEvent.click(screen.getByRole("button", { name: "Clear selection" }));
  await waitFor(() => expect(screen.queryByText(/Asking about/)).toBeNull());
  expect(page.api().editor.navigation.get().selection).toEqual([]);
  await sendTyped("And now?");
  expect(sentBody(server, 1)).toMatchObject({ userText: "And now?" });
  expect(JSON.stringify(sentBody(server, 1))).not.toContain(
    toPetrinautId("queue"),
  );
});

test("lists at most 50 selected elements on the composer and says how many more", async () => {
  const places = Array.from({ length: 60 }, (_, index) =>
    place(`place${index}`, `Place${index}`, index * 10),
  );
  const page = renderBrunchPage({
    server,
    initial: { places, transitions: [] },
  });
  await openBrunch();
  await page.navigate((current) => ({
    ...current,
    selection: places.map(({ id }) => ({
      type: "place" as const,
      id: toPetrinautId(id),
    })),
  }));
  const line = await screen.findByText(/^Asking about 60 elements: /);
  expect(line.textContent).toMatch(/ and 10 more$/);
  const tooltip = line.getAttribute("title")?.split("\n") ?? [];
  expect(tooltip).toHaveLength(51);
  expect(tooltip.at(-1)).toBe("and 10 more");
  expect(
    tooltip.slice(0, 50).every((label) => /^place: Place\d+$/.test(label)),
  ).toBe(true);
});

test("runs the host's automatic tools against the editor through refusal-aware plugin edits", async () => {
  const queue = place("queue", "Queue");
  const run = async (readonly: boolean) => {
    const handles: unknown[] = [];
    const hostAddPlace: PetrinautAiAutomaticTool =
      definePetrinautAiAutomaticTool({
        toolName: brunchTools.hashQueryEntities,
        inputParser: { parse: (raw: unknown) => raw },
        outputParser: { parse: (raw: unknown) => raw },
        execute: ({ edit, handle }) => {
          handles.push(handle);
          return edit.addPlace(queue as Parameters<typeof edit.addPlace>[0]);
        },
      });
    const page = renderBrunchPage({
      server,
      readonly,
      session: { hostTools: [hostAddPlace] },
    });
    await openBrunch();
    await sendIssuing(page, "Add a queue", [
      {
        toolCallId: "add-queue",
        toolName: brunchTools.hashQueryEntities,
        input: { entityTypes: ["Supplier"], traversalDepth: 1 },
      },
    ]);
    await waitFor(() =>
      expect(page.postedResults().has("add-queue")).toBe(true),
    );
    const result = {
      output: page.postedResults().get("add-queue")?.output,
      places: page.handle.doc()?.places.length,
      handles,
      handle: page.handle,
    };
    cleanup();
    server.reset();
    return result;
  };

  const editable = await run(false);
  expect(editable.output).toMatchObject({ applied: true });
  expect(editable.places).toBe(1);
  expect(editable.handles).toEqual([editable.handle]);

  const readOnly = await run(true);
  expect(readOnly.output).toMatchObject({
    applied: false,
    reason: { kind: "host-readonly" },
  });
  expect(readOnly.places).toBe(0);
});

const layoutAskingFirst = {
  toolCallId: "layout",
  toolName: "applyAutoLayout",
  input: { askUserFirst: true },
};

/** The auto layout's approval card, while it asks. */
const layoutApproval = () =>
  screen.queryByRole("region", { name: "Approve auto layout" });

test("refuses layout on a read-only net before asking for consent", async () => {
  const page = renderBrunchPage({
    server,
    readonly: true,
    initial: {
      places: [place("a", "A"), place("b", "B", 0)],
      transitions: [],
    },
  });
  await openBrunch();
  await sendIssuing(page, "Tidy the layout", [layoutAskingFirst]);

  await waitFor(() => expect(page.postedResults().has("layout")).toBe(true));
  expect(layoutApproval()).toBeNull();
  expect(page.postedResults().get("layout")?.output).toMatchObject({
    applied: false,
    blocked: "host-readonly",
  });
});

test("layout whose consent is open when the editor turns read-only in place is refused once allowed, and the net is unchanged", async () => {
  const initial = {
    places: [place("a", "A"), place("b", "B", 0)],
    transitions: [],
  };
  const page = renderBrunchPage({ server, initial });
  await openBrunch();
  await sendIssuing(page, "Tidy the layout", [layoutAskingFirst]);
  const approval = await screen.findByRole("region", {
    name: "Approve auto layout",
  });
  const allow = within(approval).getByRole("button", { name: "Allow" });
  const before = page.handle.doc();

  await page.enterSimulateMode();
  await waitFor(() =>
    expect(page.readOnlyReason()).toEqual({ kind: "simulate-mode" }),
  );
  fireEvent.click(allow);

  await waitFor(() => expect(page.postedResults().has("layout")).toBe(true));
  expect(page.postedResults().get("layout")?.output).toMatchObject({
    applied: false,
    blocked: "simulate-mode",
  });
  expect(page.handle.doc()).toEqual(before);
});

test("refuses a static mutation on a read-only net before its host boundary runs", async () => {
  const page = renderBrunchPage({ server, readonly: true });
  await openBrunch();
  await sendIssuing(page, "Add a queue", [
    {
      toolCallId: "read-only-place",
      toolName: "addPlace",
      input: place("queue", "Queue"),
    },
  ]);

  await waitFor(() =>
    expect(page.postedResults().has("read-only-place")).toBe(true),
  );
  expect(page.handle.doc()?.places).toEqual([]);
  expect(page.postedResults().get("read-only-place")?.output).toMatchObject({
    applied: false,
    blocked: "host-readonly",
  });
});

test("takes a reader scrolled up to the end when they send from the composer", async () => {
  server.holdHistory();
  const page = renderBrunchPage({ server });
  await openBrunch();
  await page.conversationUrl();
  await page.publish({
    messages: [
      userTurn("earlier", "submission-0", "Go"),
      reply("reply-0", "submission-0", [
        { type: "text", text: "Done.", state: "done" },
      ]),
    ],
    settlements: [{ submissionId: "submission-0", outcome: "completed" }],
  });
  act(() => server.releaseHistory());
  await screen.findByText("Done.");
  await settle();

  // jsdom's viewport, given a scrolling geometry the reader moves away from
  // the end.
  const viewport = screen.getByTestId("ai-transcript");
  const height = 1000;
  const visible = 200;
  Object.defineProperty(viewport, "scrollHeight", {
    configurable: true,
    get: () => height,
  });
  Object.defineProperty(viewport, "clientHeight", {
    configurable: true,
    value: visible,
  });
  viewport.scrollTo = ((options?: ScrollToOptions) => {
    viewport.scrollTop = Math.min(options?.top ?? 0, height - visible);
  }) as typeof viewport.scrollTo;
  for (const scrollTop of [height - visible, 100]) {
    act(() => {
      viewport.scrollTop = scrollTop;
      fireEvent.scroll(viewport);
    });
  }
  expect(
    screen.queryByRole("button", { name: "Scroll to latest" }),
  ).not.toBeNull();

  await sendTyped("Next");
  await settle();

  expect(viewport.scrollTop).toBe(height - visible);
});

test("says the transcript may be stale while Flue's observation reconnects or after it failed, and nothing once live again", async () => {
  server.holdHistory();
  const page = renderBrunchPage({ server });
  await openBrunch();
  await page.publish({
    messages: [
      userTurn("user-1", "submission-1", "A queue"),
      reply("reply-1", "submission-1", [
        { type: "text", text: "A queue it is.", state: "done" },
      ]),
    ],
    settlements: [{ submissionId: "submission-1", outcome: "completed" }],
  });
  act(() => server.releaseHistory());
  const url = await page.conversationUrl();
  const panel = screen.getByRole("complementary", { name: "AI assistant" });
  await within(panel).findByText("A queue it is.");
  const status = () =>
    within(panel)
      .queryAllByRole("status")
      .map(({ textContent }) => textContent)
      .find((text) => text.includes("Showing the last messages received"));
  expect(status()).toBeUndefined();

  act(() => server.trouble(url, { phase: "connecting" }));
  await waitFor(() =>
    expect(status()).toBe("Reconnecting. Showing the last messages received."),
  );
  act(() => server.trouble(url, { phase: "error", error: new Error("Cut") }));
  const failed =
    "Brunch can no longer follow this conversation. Showing the last messages received. Reconnect";
  await waitFor(() => expect(status()).toBe(failed));
  expect(within(panel).getByText("A queue it is.")).toBeTruthy();
  act(() => server.trouble(url, undefined));
  await settle();
  expect(status()).toBe(failed);
  fireEvent.click(within(panel).getByRole("button", { name: "Reconnect" }));
  await waitFor(() => expect(status()).toBeUndefined());
});

test("keeps the editor's panel content mounted and inert while it is closed", async () => {
  renderBrunchPage({ server });
  await openBrunch();
  const panel = await screen.findByRole("complementary", {
    name: "AI assistant",
  });
  const composer = within(panel).getByRole("textbox", {
    name: "Message AI assistant",
  });

  act(() => screen.getByRole("button", { name: "Close AI assistant" }).click());

  // Closed, the panel leaves the accessibility tree and turns inert; its
  // content stays mounted.
  await waitFor(() =>
    expect(
      document
        .querySelector('aside[aria-label="AI assistant"]')
        ?.hasAttribute("inert"),
    ).toBe(true),
  );
  expect(composer.isConnected).toBe(true);
});

test("a call claimed in one editor never runs in a replacement with identical content, and posts no result (T1)", async () => {
  const initial = { places: [place("queue", "Queue")], transitions: [] };
  const page = renderBrunchPage({ server, initial });
  await openBrunch();
  const firstUrl = await page.conversationUrl();
  const record = await sendIssuing(page, "Remove the queue", [
    {
      toolCallId: "remove",
      toolName: "removePlace",
      input: { placeId: "queue" },
    },
  ]);
  // Claimed on the first editor, waiting for the person's consent.
  await screen.findByRole("button", { name: "Allow" });
  expect(claimsOf(page, "remove")).toHaveLength(1);

  // The host loads the same saved net again, into a new handle.
  const second = createJsonDocHandle({ initial });
  page.rerender({ handle: second });
  await waitFor(() => expect(server.clients).toHaveLength(2));
  await waitFor(() =>
    expect(server.clients[0]?.observations.every(({ closed }) => closed)).toBe(
      true,
    ),
  );
  expect(server.clients[1]?.url).toBe(firstUrl);
  // The replacement's record shows the call, still pending, again and again.
  await page.publish({ messages: record, settlements: [] });
  await page.publish({ messages: [...record], settlements: [] });
  await settle();

  // The replacement never claims or runs the call, and asks no consent.
  expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
  expect(claimsOf(page, "remove")).toHaveLength(1);
  expect(second.doc()?.places).toHaveLength(1);
  expect(page.handle.doc()?.places).toHaveLength(1);
  // The first editor's run, stopped with its editor, posts no result and
  // no failure: the claim is the only browser-call request.
  expect(page.browser.bodies).toEqual([]);
  expect(server.sends).toHaveLength(1);
});
