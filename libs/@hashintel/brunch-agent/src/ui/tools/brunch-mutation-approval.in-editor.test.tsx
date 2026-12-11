/** @vitest-environment jsdom */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { use, useMemo } from "react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import { createJsonDocHandle } from "@hashintel/petrinaut-core";
import { ErrorTrackerContext } from "@hashintel/petrinaut/react";
import { Petrinaut } from "@hashintel/petrinaut/ui";
import {
  definePetrinautPlugin,
  type PetrinautPlugin,
  type PluginHook,
} from "@hashintel/petrinaut/ui/plugin";

import { AiAssistantPanel } from "../chat/ai-assistant-panel";
import { fixedBrunchAssistant } from "../chat/testing/fixed-brunch-assistant";
import { brunchPlugin, BrunchAssistantContext } from "../editor-api-plugin";
import {
  InProcessLspWorker,
  NoopResizeObserver,
} from "../testing/petrinaut-jsdom";
import {
  createBrunchMutationApprovalComponents,
  createBrunchMutationApprovalCoordinator,
  createBrunchMutationApprovalInteractiveTools,
  useBrunchMutationApprovalTools,
  type BrunchMutationApprovalCoordinator,
} from "./brunch-mutation-approval";

import type {
  PetrinautAiAssistant,
  PetrinautAiToolApprovals,
} from "../chat/petrinaut";
import type { UIMessageChunk } from "ai";

await vi.hoisted(async () => {
  const { installPetrinautDomShims } =
    await import("../testing/petrinaut-jsdom");
  installPetrinautDomShims();
});

beforeAll(async () => {
  // Settle the editor's import and theme setup before mounting.
  const monaco = await import("monaco-editor");
  monaco.editor.setTheme("vs");
}, 30_000);

afterEach(() => {
  cleanup();
  localStorage.clear();
});

// Brunch's calls arrive as dynamic tools, which the editor leaves to the host:
// a static `tool-deleteItemsByIds` part is one the editor runs itself.
type IssuedCall = {
  readonly toolCallId: string;
  readonly toolName: string;
  readonly input: unknown;
};

/**
 * A reply that issues `calls` in one step and stays open, as a real one does
 * while the user decides. If a call ever settled without them, a stream that
 * closed at once would let the editor's chat send again in a loop that
 * starves the test's timers.
 */
const liveTurn = (calls: readonly IssuedCall[]) => ({
  reconnectToStream: () => Promise.resolve(null),
  sendMessages: () =>
    Promise.resolve(
      new ReadableStream<UIMessageChunk>({
        start: (controller) => {
          controller.enqueue({ type: "start" });
          controller.enqueue({ type: "start-step" });
          for (const call of calls) {
            controller.enqueue({
              type: "tool-input-available",
              dynamic: true,
              ...call,
            });
          }
        },
      }),
    ),
});

/**
 * The calls as the editor's own in-band tools, which run in the browser and
 * wait at admission for the user's answer; these never finish running.
 */
const inBandToolsFor = (
  calls: readonly IssuedCall[],
): NonNullable<PetrinautAiAssistant["inBandBrowserTools"]> => ({
  has: (toolName) => calls.some((call) => call.toolName === toolName),
  run: () => new Promise<never>(() => {}),
});

/** Opens the editor's assistant and sends a message from its composer. */
const sendFromComposer = async (text: string) => {
  await act(async () =>
    fireEvent.click(
      await screen.findByRole("button", { name: "Show AI assistant" }),
    ),
  );
  fireEvent.change(
    screen.getByRole("textbox", { name: "Message AI assistant" }),
    { target: { value: text } },
  );
  await act(async () =>
    fireEvent.click(screen.getByRole("button", { name: "Send message" })),
  );
};

const removal: IssuedCall = {
  toolName: "deleteItemsByIds",
  toolCallId: "delete-1",
  input: { items: [{ type: "place", id: "queue" }] },
};

/** The approval gate as the assistant hands it to the chat. */
const toolApprovalsOf = (
  coordinator: BrunchMutationApprovalCoordinator,
): PetrinautAiToolApprovals => ({
  subscribe: coordinator.subscribe,
  getPendingSnapshot: coordinator.getPendingSnapshot,
  approvalState: (toolCallId) => coordinator.approvalState(toolCallId),
  resolve: (toolCallId, kind) => coordinator.resolve(toolCallId, kind),
  refusedByPerson: (toolCallId) => coordinator.refusedByPerson(toolCallId),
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
  const assistant = use(BrunchAssistantContext)?.assistant ?? null;
  if (assistant === null) throw new Error("No assistant to render");
  return {
    assistant: {
      content: <AiAssistantPanel aiAssistant={assistant} api={api} />,
    },
  };
};

/**
 * Brunch's chat with the Brunch plugin left out, which production never does:
 * the only way its cards can render without the plugin's `api`.
 */
const chatWithoutBrunchPlugin = ChatWithoutBrunchPlugin(
  useChatWithoutBrunchPlugin,
);

/**
 * Opens the real editor's assistant on a reply whose one destructive call
 * waits for approval, with `plugins` installed and Brunch's assistant bridged
 * to them as the demo shell bridges it.
 */
const openPendingApproval = async (plugins: readonly PetrinautPlugin[]) => {
  // Kept until the environment is disposed: the language server starts lazily.
  vi.stubGlobal("ResizeObserver", NoopResizeObserver);
  vi.stubGlobal("Worker", InProcessLspWorker);
  const coordinator = createBrunchMutationApprovalCoordinator();
  coordinator.open();
  void coordinator.request({
    toolCallId: "delete-1",
    toolName: "deleteItemsByIds",
    signal: new AbortController().signal,
  });
  const aiAssistant: PetrinautAiAssistant = {
    interactiveTools: createBrunchMutationApprovalInteractiveTools(
      createBrunchMutationApprovalComponents(coordinator),
      coordinator.getPendingSnapshot(),
    ),
    toolApprovals: toolApprovalsOf(coordinator),
    inBandBrowserTools: inBandToolsFor([removal]),
    transport: liveTurn([removal]),
  };
  const captureException = vi.fn();
  render(
    <ErrorTrackerContext value={{ captureException }}>
      <BrunchAssistantContext value={fixedBrunchAssistant(aiAssistant)}>
        <Petrinaut
          handle={createJsonDocHandle({
            initial: { places: [], transitions: [] },
          })}
          plugins={plugins}
        />
      </BrunchAssistantContext>
    </ErrorTrackerContext>,
  );
  await sendFromComposer("Remove the queue");
  return { captureException };
};

test("with the Brunch plugin, a removal waiting in a running reply shows its approval", async () => {
  const { captureException } = await openPendingApproval([brunchPlugin]);

  expect(await screen.findByRole("button", { name: "Allow" })).not.toBeNull();
  expect(captureException).not.toHaveBeenCalled();
});

test("without the Brunch plugin, the approval says why it can't show and reports it", async () => {
  const { captureException } = await openPendingApproval([
    chatWithoutBrunchPlugin,
  ]);

  // Plain queries: a failing `findBy` prints the whole editor's DOM.
  await vi.waitFor(() =>
    expect(captureException).toHaveBeenCalledWith(expect.any(Error), {
      source: "brunch.editor-plugin",
    }),
  );
  expect(
    screen
      .queryByText(/its editor plugin isn’t running/u)
      ?.getAttribute("role"),
  ).toBe("alert");
  expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
});

// Two removals in one step, as Brunch sends them: the second asks for approval
// only after the first was allowed, while the stream is quiet.
const twoRemovals: readonly IssuedCall[] = ["remove-1", "remove-2"].map(
  (toolCallId, index) => ({
    toolName: "removePlace",
    toolCallId,
    input: { placeId: `place-${index + 1}` },
  }),
);

const ApprovingEditor = ({
  coordinator,
}: {
  coordinator: BrunchMutationApprovalCoordinator;
}) => {
  const interactiveTools = useBrunchMutationApprovalTools(coordinator);
  const aiAssistant = useMemo<PetrinautAiAssistant>(
    () => ({
      interactiveTools,
      toolApprovals: toolApprovalsOf(coordinator),
      inBandBrowserTools: inBandToolsFor(twoRemovals),
      transport: liveTurn(twoRemovals),
    }),
    [interactiveTools, coordinator],
  );
  const handle = useMemo(
    () => createJsonDocHandle({ initial: { places: [], transitions: [] } }),
    [],
  );
  return (
    <BrunchAssistantContext value={fixedBrunchAssistant(aiAssistant)}>
      <Petrinaut handle={handle} plugins={[brunchPlugin]} />
    </BrunchAssistantContext>
  );
};

test("a removal that starts waiting in a running reply after an earlier one was allowed still shows its approval", async () => {
  vi.stubGlobal("ResizeObserver", NoopResizeObserver);
  vi.stubGlobal("Worker", InProcessLspWorker);
  const coordinator = createBrunchMutationApprovalCoordinator();
  coordinator.open();
  render(
    <ErrorTrackerContext value={{ captureException: vi.fn() }}>
      <ApprovingEditor coordinator={coordinator} />
    </ErrorTrackerContext>,
  );
  await sendFromComposer("Remove both places");
  const request = (toolCallId: string) =>
    coordinator.request({
      toolCallId,
      toolName: "removePlace",
      signal: new AbortController().signal,
    });

  let first: ReturnType<typeof request> | undefined;
  act(() => {
    first = request("remove-1");
  });
  await act(async () =>
    fireEvent.click(await screen.findByRole("button", { name: "Allow" })),
  );
  await expect(first).resolves.toEqual({ decision: "allow" });
  expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();

  act(() => {
    void request("remove-2");
  });
  expect(await screen.findByRole("button", { name: "Allow" })).not.toBeNull();
  coordinator.close();
});
