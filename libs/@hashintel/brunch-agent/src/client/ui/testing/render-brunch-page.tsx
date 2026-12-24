/**
 * The real page for in-editor tests: Brunch's provider, the actual Brunch
 * plugin and editor, on the in-memory Flue server the test file mocks
 * `@flue/sdk` with. The page's sends, aborts and browser requests are
 * recorded, the test publishes what the conversation's record shows, and it
 * issues the browser calls a claim finds.
 */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { expect, vi } from "vitest";

import { createJsonDocHandle } from "@hashintel/petrinaut-core";
import {
  ErrorTrackerContext,
  useReadOnlyReason,
} from "@hashintel/petrinaut/react";
import { Petrinaut } from "@hashintel/petrinaut/ui";
import {
  definePetrinautPlugin,
  type PetrinautPlugin,
  type PluginHook,
} from "@hashintel/petrinaut/ui/plugin";

import { parsePetrinautUserMessageBody } from "../../../contracts/hosts/petrinaut/contextual-user-message";
import { findComposerField } from "../../../testing/composer-field";
import {
  brunchEvaluationConversationIdFrom,
  ordinaryConstructionConversationIdFrom,
} from "../../hosts/petrinaut/document-conversation";
import {
  BrunchProvider,
  type BrunchProviderSession,
} from "../panel/brunch-provider";
import { brunchPlugin } from "../panel/editor-api-plugin";
import {
  createBrowserCallFetch,
  type FakeFlueServer,
} from "./fake-flue-server";

import type { BrunchEditorApi } from "../../hosts/petrinaut/editor-api";
import type { FlueConversationState } from "@flue/sdk";
import type { PetrinautDocHandle } from "@hashintel/petrinaut-core";

const ApiProbePlugin = definePetrinautPlugin({
  id: "test.api-probe",
  name: "API probe",
  description: "Hands the test the editor's plugin api.",
  author: "HASH",
  access: { document: "read", editor: "write" },
});

type EditorNavigate = BrunchEditorApi["editor"]["navigate"];

/** The page's document, and the conversation its session binds first. */
export const brunchPageDocumentId = "net-1";
export const brunchPageConversationId = brunchEvaluationConversationIdFrom(
  ordinaryConstructionConversationIdFrom(brunchPageDocumentId),
);

export type BrunchPageOptions = {
  readonly server: FakeFlueServer;
  readonly initial?: Parameters<typeof createJsonDocHandle>[0]["initial"];
  readonly readonly?: boolean;
  /** Whether the editor lists Brunch's own plugin; `false` leaves its content out. */
  readonly brunch?: boolean;
  /** Further plugins, after Brunch's and the probe. */
  readonly plugins?: readonly PetrinautPlugin[];
  readonly captureException?: (error: unknown, context?: unknown) => void;
  readonly session?: Partial<BrunchProviderSession>;
};

/**
 * Renders `<BrunchProvider>` over `<Petrinaut>` with the Brunch plugin and a
 * probe of the editor's plugin api. `issue` makes a browser call claimable,
 * as the server issues it to this page.
 */
export const renderBrunchPage = ({
  server,
  initial = { places: [], transitions: [] },
  readonly = false,
  brunch = true,
  plugins = [],
  captureException = () => {},
  session = {},
}: BrunchPageOptions) => {
  const issued = new Map<string, { toolName: string; input: unknown }>();
  const browser = createBrowserCallFetch((toolCallId, binding) => {
    const call = issued.get(toolCallId);
    return call === undefined || binding === null
      ? undefined
      : {
          capability: `capability-${toolCallId}`,
          binding,
          toolName: call.toolName,
          input: call.input,
        };
  });
  const apis: BrunchEditorApi[] = [];
  const navigators: EditorNavigate[] = [];
  const readOnlyReasons: ReturnType<typeof useReadOnlyReason>[] = [];
  const useApiProbe: PluginHook<typeof ApiProbePlugin> = (api) => {
    apis.push(api as unknown as BrunchEditorApi);
    const { editor } = api;
    navigators.push(((...args: Parameters<EditorNavigate>) =>
      editor.navigate(...args)) as EditorNavigate);
    readOnlyReasons.push(useReadOnlyReason());
    return {};
  };
  const apiProbe = ApiProbePlugin(useApiProbe);
  const pointer = {
    conversationId: null,
    start: vi.fn<(id: string) => void>(),
    replace: vi.fn<(id: string) => void>(),
  };
  type Next = {
    readonly handle?: PetrinautDocHandle;
    readonly readonly?: boolean;
    readonly session?: Partial<BrunchProviderSession>;
  };
  const page = (handle: PetrinautDocHandle, next: Next) => (
    <ErrorTrackerContext value={{ captureException }}>
      <BrunchProvider
        session={{
          actorKey: "test-owner",
          chatEndpoint: "/agents/petrinaut",
          fetch: browser.fetch,
          openDocument: {
            documentId: brunchPageDocumentId,
            editor: { handle, readTitle: () => "Net" },
          },
          conversationPointer: pointer,
          voice: { enabled: false, realtime: false },
          interviewBudget: { enabled: false, level: "off", setLevel: () => {} },
          words: { enabled: false },
          ...next.session,
        }}
      >
        <Petrinaut
          handle={handle}
          plugins={[...(brunch ? [brunchPlugin] : []), apiProbe, ...plugins]}
          readonly={next.readonly ?? false}
        />
      </BrunchProvider>
    </ErrorTrackerContext>
  );
  const handle = createJsonDocHandle({ initial });
  const view = render(page(handle, { readonly, session }));
  let shown = { handle, readonly, session };

  /** The conversation instance the latest client reaches. */
  const conversationUrl = async () => {
    await vi.waitFor(() => expect(server.clients.length).toBeGreaterThan(0));
    return server.clients.at(-1)!.url;
  };

  return {
    browser,
    pointer,
    handle,
    issued,
    /** The editor's plugin api as it is now. */
    api: () => {
      const editorApi = apis.at(-1);
      if (editorApi === undefined)
        throw new Error("The editor gave no api yet.");
      return editorApi;
    },
    /** The editor's read-only reason as it last rendered. */
    readOnlyReason: () => readOnlyReasons.at(-1),
    /** Moves the editor, as its own controls do. */
    navigate: (...args: Parameters<EditorNavigate>) =>
      act(async () => {
        navigators.at(-1)?.(...args);
      }),
    /** Moves the editor to Simulate in place, as its own controls do. */
    enterSimulateMode: () =>
      act(async () => {
        navigators.at(-1)?.({ mode: "simulate" });
      }),
    conversationUrl,
    /** Issues `toolName` with `input` as call `toolCallId`, to whichever page claims it. */
    issue: (toolCallId: string, toolName: string, input: unknown = {}) => {
      issued.set(toolCallId, { toolName, input });
    },
    /** Shows `state` as the latest client's conversation record. */
    publish: async (state: Omit<FlueConversationState, "conversationId">) => {
      const url = await conversationUrl();
      await act(async () => {
        server.publish(url, {
          conversationId: brunchPageConversationId,
          ...state,
        });
      });
    },
    rerender: (next: Next = {}) => {
      shown = {
        handle: next.handle ?? shown.handle,
        readonly: next.readonly ?? shown.readonly,
        session: next.session ?? shown.session,
      };
      view.rerender(page(shown.handle, shown));
    },
    /** The results this page posted for its browser calls, by call id. */
    postedResults: () =>
      new Map(
        browser.bodies.flatMap(({ path, body }) => {
          const match = /\/browser-calls\/([^/]+)$/u.exec(path);
          return match === null
            ? []
            : [
                [
                  decodeURIComponent(match[1] ?? ""),
                  body as { output: unknown },
                ],
              ];
        }),
      ),
  };
};

export type BrunchPage = ReturnType<typeof renderBrunchPage>;

/** Opens Brunch's panel and returns its composer. */
export const openBrunch = async () => {
  fireEvent.click(
    await screen.findByRole("button", { name: "Show AI assistant" }),
  );
  return findComposerField();
};

/** Lets the panel's 80ms message throttle and any follow-on effects run. */
export const settle = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 200)));

type RecordMessage = FlueConversationState["messages"][number];
type RecordPart = RecordMessage["parts"][number];

export const userTurn = (
  id: string,
  submissionId: string,
  text: string,
): RecordMessage => ({
  id,
  role: "user",
  purpose: "user",
  display: "visible",
  submissionId,
  parts: [{ type: "text", text, state: "done" }],
});

export const reply = (
  id: string,
  submissionId: string,
  parts: readonly RecordPart[],
): RecordMessage => ({
  id,
  role: "assistant",
  purpose: "assistant",
  display: "visible",
  submissionId,
  parts: [...parts],
});

/** A browser call the reply is waiting on: issued, its input complete. */
export const pendingCall = (
  toolCallId: string,
  toolName: string,
  input: unknown = {},
): RecordPart =>
  ({
    type: "dynamic-tool",
    toolCallId,
    toolName,
    state: "input-available",
    input,
  }) as RecordPart;

/** The page's id of its `index`th send, as its delivery key carries it. */
export const sentMessageId = (server: FakeFlueServer, index: number) => {
  const key = server.sends[index]?.idempotencyKey;
  if (key === undefined) throw new Error(`No send ${index} reached Flue.`);
  return key.replace(/^ai-sdk:user:/u, "");
};

/** The user message body of the `index`th send, as Brunch's server reads it. */
export const sentBody = (server: FakeFlueServer, index: number) => {
  const message = server.sends[index]?.message as
    | { readonly body?: unknown }
    | undefined;
  if (typeof message?.body !== "string") {
    throw new Error(`Send ${index} carried no user message body.`);
  }
  return parsePetrinautUserMessageBody(message.body);
};
