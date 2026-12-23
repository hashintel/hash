/** @vitest-environment jsdom */
import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from "@testing-library/react";
import { use, useLayoutEffect } from "react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import {
  definePetrinautPlugin,
  type PluginHook,
} from "@hashintel/petrinaut/ui/plugin";

import {
  composerField,
  replaceComposerText,
} from "../../../testing/composer-field";
import {
  InProcessLspWorker,
  NoopResizeObserver,
  preloadLanguageServer,
} from "../../../testing/petrinaut-jsdom";
import { BrunchAssistantContext } from "../panel/editor-api-plugin";
import { BrunchPanel } from "../panel/panel";
import {
  openBrunch,
  pendingCall,
  renderBrunchPage,
  reply,
  sentMessageId,
  userTurn,
  type BrunchPage,
} from "../testing/render-brunch-page";

import type { BrunchEditorApi } from "../../hosts/petrinaut/editor-api";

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

const place = (id: string, name = "Queue") => ({
  id,
  name,
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
});

/**
 * Sends `text` from the composer, then publishes its running reply waiting
 * on `removals`, each a `removePlace` issued to this page.
 */
const sendRemoving = async (
  page: BrunchPage,
  text: string,
  removals: readonly { toolCallId: string; placeId: string }[],
) => {
  await replaceComposerText(composerField(), text);
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(server.sends).toHaveLength(1));
  for (const { toolCallId, placeId } of removals) {
    page.issue(toolCallId, "removePlace", { placeId });
  }
  await page.publish({
    messages: [
      userTurn(sentMessageId(server, 0), "submission-1", text),
      reply(
        "reply-1",
        "submission-1",
        removals.map(({ toolCallId, placeId }) =>
          pendingCall(toolCallId, "removePlace", { placeId }),
        ),
      ),
    ],
    settlements: [],
  });
};

const allow = () => screen.queryByRole("button", { name: "Allow" });

test("with the Brunch plugin, a removal waiting in a running reply shows its approval", async () => {
  const captureException = vi.fn();
  const page = renderBrunchPage({
    server,
    captureException,
    initial: { places: [place("queue")], transitions: [] },
  });
  await openBrunch();
  await sendRemoving(page, "Remove the queue", [
    { toolCallId: "remove-1", placeId: "queue" },
  ]);

  expect(
    await screen.findByRole("region", { name: "Approve destructive edits" }),
  ).not.toBeNull();
  expect(allow()).not.toBeNull();
  expect(captureException).not.toHaveBeenCalled();
});

const ChatWithoutBrunchPlugin = definePetrinautPlugin({
  id: "test.chat-without-brunch",
  name: "Brunch's chat without its plugin",
  description: "Renders Brunch's chat as another plugin's assistant.",
  author: "HASH",
  access: { document: "write", experiments: "write", editor: "write" },
  assistant: true,
});

const useChatWithoutBrunchPlugin: PluginHook<typeof ChatWithoutBrunchPlugin> = (
  api,
) => {
  const host = use(BrunchAssistantContext);
  if (host === null) throw new Error("No Brunch host above the editor");
  const editorApi = api as unknown as BrunchEditorApi;
  const { show } = host;
  useLayoutEffect(
    () => show({ api: editorApi, editRefusal: () => null }),
    [show, editorApi],
  );
  return {
    assistant: {
      content:
        host.assistant === null ? null : (
          <BrunchPanel config={host.assistant} api={editorApi} />
        ),
    },
  };
};

/**
 * Brunch's chat with the Brunch plugin left out, which production never does:
 * the host's session runs on this plugin's editor, and nothing provides the
 * Brunch plugin's `api` to its cards.
 */
const chatWithoutBrunchPlugin = ChatWithoutBrunchPlugin(
  useChatWithoutBrunchPlugin,
);

test("without the Brunch plugin, the approval says why it can't show and reports it", async () => {
  const captureException = vi.fn();
  const page = renderBrunchPage({
    server,
    captureException,
    brunch: false,
    plugins: [chatWithoutBrunchPlugin],
    initial: { places: [place("queue")], transitions: [] },
  });
  await openBrunch();
  // The composer's own controls already say so.
  const missing = () =>
    screen
      .queryAllByText(/its editor plugin isn’t running/u)
      .filter((element) => element.getAttribute("role") === "alert");
  const before = missing().length;

  await sendRemoving(page, "Remove the queue", [
    { toolCallId: "remove-1", placeId: "queue" },
  ]);

  // The waiting removal's card says so in its place, with nothing to answer.
  // Plain queries: a failing `findBy` prints the whole editor's DOM.
  await vi.waitFor(() => expect(missing().length).toBe(before + 1));
  expect(
    page.browser.requests.filter((request) =>
      request.endsWith("/browser-calls/remove-1"),
    ),
  ).toHaveLength(1);
  expect(captureException).toHaveBeenCalledWith(expect.any(Error), {
    source: "brunch.editor-plugin",
  });
  expect(allow()).toBeNull();
  expect(page.handle.doc()?.places).toHaveLength(1);
});

test("a removal that starts waiting in a running reply after an earlier one was allowed still shows its approval", async () => {
  const page = renderBrunchPage({
    server,
    initial: {
      places: [place("first", "First"), place("second", "Second")],
      transitions: [],
    },
  });
  await openBrunch();
  await sendRemoving(page, "Remove both places", [
    { toolCallId: "remove-1", placeId: "first" },
    { toolCallId: "remove-2", placeId: "second" },
  ]);

  await act(async () =>
    fireEvent.click(await screen.findByRole("button", { name: "Allow" })),
  );
  await waitFor(() => expect(page.postedResults().has("remove-1")).toBe(true));
  expect(page.handle.doc()?.places.map(({ name }) => name)).toEqual(["Second"]);

  // The second asks only once the first ran.
  expect(await screen.findByRole("button", { name: "Allow" })).not.toBeNull();
  expect(page.postedResults().has("remove-2")).toBe(false);
  expect(page.handle.doc()?.places).toHaveLength(1);
});
