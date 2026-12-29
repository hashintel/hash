/**
 * @vitest-environment jsdom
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
import { StrictMode, useEffect } from "react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";
import { z } from "zod";

import { brunchTools, browserExecutedToolNames } from "@hashintel/brunch-agent";
import {
  createExperimentToolName,
  createJsonDocHandle,
  createPetrinaut,
  getLatestNetDefinitionToolName,
  getNetCompilationErrorsToolName,
  readPetrinautDocToolName,
  setNetTitleToolName,
  type LanguageClient,
  type PetrinautExperimentRequest,
  type PetrinautExperimentResult,
  type SDCPN,
} from "@hashintel/petrinaut-core";
import { NotificationsProvider } from "@hashintel/petrinaut/react";

import { hashProcessEditorId } from "../../../contracts/hosts/hash/petrinaut-tools";
import {
  focusComposerAtEnd,
  readComposerText,
  replaceComposerText,
  typeInComposer,
} from "../../../testing/composer-field";
import { openSession } from "../../flue/open-session";
import { hashPetrinautHostTools } from "../../hosts/hash/hash-petrinaut-host-tools";
import { definePetrinautAiAutomaticTool } from "../../tools/ai-automatic-tool";
import { approvalOptionsFor } from "../../tools/approval-policy";
import { createBrunchMutationApprovalCoordinator } from "../cards/brunch-mutation-approval";
import { preloadMarkdown } from "../chat/markdown";
import { createTestEditorApi } from "../testing/create-test-editor-api";
import { createBrowserCallFetch } from "../testing/fake-flue-server";
import { TestAssistantPanel } from "../testing/test-assistant-panel";
import { createEditorBrowserCalls } from "./editor-browser-calls";
import { BrunchPanel } from "./panel";

import type { PetrinautAiComposerControlContext } from "../../hosts/petrinaut/composer-control";
import type { PetrinautAiAutomaticTool } from "../../tools/ai-automatic-tool";
import type { BrunchComposerHandle, BrunchPanelConfig } from "./petrinaut";
import type { FlueConversationState } from "@flue/sdk";
import type { PluginExperiments } from "@hashintel/petrinaut/ui/plugin";

const flue = await vi.hoisted(async () =>
  (await import("../testing/fake-flue-server")).createFakeFlueServer(),
);

vi.mock("@flue/sdk", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@flue/sdk")>()),
  createFlueClient: (options: { url: string; fetch?: typeof fetch }) =>
    flue.createFlueClient(options),
}));

vi.mock("@hashintel/petrinaut/ui/plugin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@hashintel/petrinaut/ui/plugin")>()),
  ...(await import("../testing/test-assistant-panel")).assistantPanelMocks,
}));

vi.mock("./temporary-editor-compat", () => ({
  useTemporaryEditRefusal: () => () => null,
}));

beforeAll(() => preloadMarkdown(undefined));

beforeAll(() => {
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  vi.stubGlobal(
    "ResizeObserver",
    class {
      public disconnect() {}
      public observe() {}
      public unobserve() {}
    },
  );
});

const teardown: (() => void)[] = [];

afterEach(() => {
  cleanup();
  for (const end of teardown.splice(0).reverse()) end();
  flue.reset();
});

const conversationId = "panel-conversation";

const emptyNet: SDCPN = {
  places: [],
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
  components: [],
  componentInstances: [],
};

type RecordMessage = FlueConversationState["messages"][number];
type RecordPart = RecordMessage["parts"][number];

const userTurn = (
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

const reply = (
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
const pendingCall = (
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

/** The server's side of a claim: every call in `calls` is issued to this page's binding. */
const issuedFrom =
  (calls: ReadonlyMap<string, { toolName: string; input: unknown }>) =>
  (toolCallId: string, binding: string | null) => {
    const call = calls.get(toolCallId);
    return call === undefined || binding === null
      ? undefined
      : {
          capability: `capability-${toolCallId}`,
          binding,
          toolName: call.toolName,
          input: call.input,
        };
  };

type MountOptions = {
  readonly assistant?: (assistant: BrunchPanelConfig) => BrunchPanelConfig;
  readonly automaticTools?: readonly PetrinautAiAutomaticTool[];
  readonly requestDiagnostics?: LanguageClient["requestDiagnostics"];
  readonly runExperiment?: PluginExperiments["run"];
  readonly initial?: SDCPN;
  readonly strict?: boolean;
  readonly isOpen?: boolean;
  readonly initialMessage?: string;
  readonly record?: Omit<FlueConversationState, "conversationId">;
};

/**
 * Opens a real page session on the in-memory Flue server and mounts the
 * actual BrunchPanel on it, as the provider builds it: the session's browser
 * calls run through the editor's executors against a real core instance.
 * `issue` makes a call claimable, as the server issues it.
 */
const mountPanel = async ({
  assistant = (base) => base,
  automaticTools = [],
  requestDiagnostics,
  runExperiment,
  initial = emptyNet,
  strict = false,
  isOpen = true,
  initialMessage,
  record,
}: MountOptions = {}) => {
  const handle = createJsonDocHandle({ id: conversationId, initial });
  const instance = createPetrinaut({ document: handle });
  teardown.push(() => instance.dispose());
  const api = createTestEditorApi(instance, {
    ...(requestDiagnostics === undefined ? {} : { requestDiagnostics }),
    ...(runExperiment === undefined ? {} : { runExperiment }),
  });
  const issuedCalls = new Map<string, { toolName: string; input: unknown }>();
  const browser = createBrowserCallFetch(issuedFrom(issuedCalls));
  const execute = vi.fn<(toolName: string) => void>();
  const editorCalls = createEditorBrowserCalls({
    editor: { api, editRefusal: () => null },
    handle,
    automaticTools: () => automaticTools,
  });
  teardown.push(() => editorCalls.dispose());
  const failures: unknown[] = [];
  let composer: BrunchComposerHandle | null = null;
  if (record !== undefined) flue.holdHistory();
  const pageSession = await openSession({
    connection: {
      actorKey: "panel-owner",
      chatEndpoint: "/agents/petrinaut",
      fetch: () => browser.fetch,
    },
    binding: { conversationId, documentId: conversationId },
    tools: {
      clientToolNames: browserExecutedToolNames,
      dynamicClientToolNames: browserExecutedToolNames,
    },
    editor: {
      metadataFor: () => undefined,
      prepareInput: () => {},
      acceptsRevision: () => true,
      forgetCall: () => {},
      execute: (call) => {
        execute(call.toolName);
        return editorCalls.execute(call);
      },
    },
    approvals: {
      createCoordinator: createBrunchMutationApprovalCoordinator,
      optionsFor: approvalOptionsFor,
      admissionFor: () => async () => ({ admitted: true }),
    },
    restoreDraft: (text) => composer?.setText(composer.getText() || text),
    report: (error) => failures.push(error),
  });
  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    pageSession.end();
  };
  teardown.push(end);
  const url = flue.clients.at(-1)?.url;
  if (url === undefined) throw new Error("The session built no Flue client.");
  if (record !== undefined) {
    flue.publish(url, { conversationId, ...record });
    flue.releaseHistory();
  }
  const base: BrunchPanelConfig = {
    conversationId,
    automaticTools,
    session: {
      source: pageSession.source,
      ownCalls: pageSession.ownCalls,
      experiments: editorCalls.experiments,
      send: pageSession.send,
      registerComposer: (next) => {
        composer = next;
        return () => {
          if (composer === next) composer = null;
        };
      },
    },
  };
  const panelFor = (
    config: BrunchPanelConfig,
    open: boolean,
    message: string | undefined,
  ) => {
    const panel = (
      <NotificationsProvider>
        <TestAssistantPanel isOpen={open}>
          <BrunchPanel
            config={config}
            api={api}
            initialMessage={message ?? null}
          />
        </TestAssistantPanel>
      </NotificationsProvider>
    );
    return strict ? <StrictMode>{panel}</StrictMode> : panel;
  };
  const panelConfig = assistant(base);
  const rendered = render(panelFor(panelConfig, isOpen, initialMessage));
  return {
    api,
    instance,
    handle,
    browser,
    execute,
    failures,
    session: pageSession,
    end,
    client: () => flue.clients.find((client) => client.url === url),
    /** Shows `state` as the conversation's record, as the server publishes it. */
    publish: (state: Omit<FlueConversationState, "conversationId">) =>
      act(async () => {
        flue.publish(url, { conversationId, ...state });
      }),
    /** Issues `toolName` with `input` as call `toolCallId`, to whichever page claims it. */
    issue: (toolCallId: string, toolName: string, input: unknown = {}) => {
      issuedCalls.set(toolCallId, { toolName, input });
    },
    rerender: (
      next: BrunchPanelConfig,
      options: { isOpen?: boolean; initialMessage?: string } = {},
    ) =>
      rendered.rerender(
        panelFor(
          next,
          options.isOpen ?? isOpen,
          options.initialMessage ?? initialMessage,
        ),
      ),
    unmount: () => rendered.unmount(),
    assistant: panelConfig,
  };
};

type Panel = Awaited<ReturnType<typeof mountPanel>>;

const textbox = () =>
  screen.getByRole("textbox", { name: "Message AI assistant" });

/** The page's id of its `index`th send, as its delivery key carries it. */
const sentMessageId = (index: number) => {
  const key = flue.sends[index]?.idempotencyKey;
  if (key === undefined) throw new Error(`No send ${index} reached Flue.`);
  return key.replace(/^ai-sdk:user:/u, "");
};

/** Types `text` and sends it with the composer's Send, then waits for Flue to have it. */
const sendTyped = async (text: string) => {
  const before = flue.sends.length;
  await replaceComposerText(textbox(), text);
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
  await waitFor(() => expect(flue.sends).toHaveLength(before + 1));
  return sentMessageId(before);
};

/** The results this page posted for its browser calls, by call id. */
const postedResults = (panel: Panel) =>
  new Map(
    panel.browser.bodies.flatMap(({ path, body }) => {
      const match = /\/browser-calls\/([^/]+)$/u.exec(path);
      return match === null
        ? []
        : [[decodeURIComponent(match[1] ?? ""), body as { output: unknown }]];
    }),
  );

/** Sends `text`, then publishes its running reply waiting on `calls`, each issued to this page. */
const sendIssuing = async (
  panel: Panel,
  text: string,
  calls: readonly {
    toolCallId: string;
    toolName: string;
    input?: unknown;
  }[],
) => {
  const messageId = await sendTyped(text);
  for (const { toolCallId, toolName, input } of calls) {
    panel.issue(toolCallId, toolName, input ?? {});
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
  await panel.publish({ messages, settlements: [] });
  return messages;
};

const hashRead = {
  toolName: brunchTools.hashQueryEntities,
  input: { entityTypes: ["Supplier"], traversalDepth: 1 },
};

/** HASH's entity read as its host runs it: open until its signal aborts. */
const heldEntityRead = () => {
  const signals: AbortSignal[] = [];
  const tool = definePetrinautAiAutomaticTool({
    toolName: brunchTools.hashQueryEntities,
    inputParser: z.object({
      entityTypes: z.array(z.string()),
      traversalDepth: z.number(),
    }),
    outputParser: z.object({ entities: z.array(z.unknown()) }),
    execute: ({ signal }) =>
      new Promise<{ entities: unknown[] }>((_resolve, reject) => {
        signals.push(signal);
        signal.addEventListener("abort", () => reject(signal.reason), {
          once: true,
        });
      }),
  });
  return { tool, signals };
};

const newPlace = {
  id: "place-1",
  name: "Queue",
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
};

test("in StrictMode an issued change runs once against the editor and its result posts once", async () => {
  const panel = await mountPanel({ strict: true });
  await sendIssuing(panel, "Add a queue and read the net", [
    { toolCallId: "add", toolName: "addPlace", input: newPlace },
    { toolCallId: "read", toolName: getLatestNetDefinitionToolName },
  ]);

  await waitFor(() => expect(postedResults(panel).has("read")).toBe(true));
  expect(panel.execute.mock.calls).toEqual([
    ["addPlace"],
    [getLatestNetDefinitionToolName],
  ]);
  expect(
    panel.instance.definition.get().places.map(({ name }) => name),
  ).toEqual(["Queue"]);
  // The read ran after the change, at its own lane turn.
  expect(postedResults(panel).get("read")?.output).toMatchObject({
    definition: { places: [expect.objectContaining({ name: "Queue" })] },
  });
  expect(
    panel.browser.bodies.filter(({ path }) =>
      path.endsWith("/browser-calls/add"),
    ),
  ).toHaveLength(1);
  expect(panel.failures).toEqual([]);
});

test("both diagnostics routes give the agent the editor's diagnostics of the net as it is after a change", async () => {
  const requestDiagnostics = vi
    .fn<LanguageClient["requestDiagnostics"]>()
    .mockResolvedValue({ byUri: new Map(), total: 0, errorCount: 0 });
  const panel = await mountPanel({
    requestDiagnostics,
    automaticTools: hashPetrinautHostTools,
  });
  const editor = { editor_id: hashProcessEditorId };
  await sendIssuing(panel, "Check, change, check again", [
    { toolCallId: "check-before", toolName: getNetCompilationErrorsToolName },
    { toolCallId: "add", toolName: "addPlace", input: newPlace },
    { toolCallId: "check-after", toolName: getNetCompilationErrorsToolName },
    {
      toolCallId: "hash-check-after",
      toolName: "petrinaut_get_diagnostics",
      input: editor,
    },
  ]);

  await waitFor(() =>
    expect(postedResults(panel).has("hash-check-after")).toBe(true),
  );
  const posted = postedResults(panel);
  for (const toolCallId of [
    "check-before",
    "check-after",
    "hash-check-after",
  ]) {
    expect(posted.get(toolCallId)?.output).toContain(
      "No errors or warnings found in net function code.",
    );
  }
  // Each check asked the editor about the net it holds then: no pushed
  // diagnostics change was needed for the checks after the change.
  expect(
    requestDiagnostics.mock.calls.map(
      ([definition]) => definition.places.length,
    ),
  ).toEqual([0, 1, 1]);
  expect(panel.failures).toEqual([]);
});

test("the editor's own calls post their results: the guide page, and a title the host gives no way to edit left unchanged", async () => {
  const panel = await mountPanel();
  await sendIssuing(panel, "Read the guide and rename the net", [
    {
      toolCallId: "guide",
      toolName: readPetrinautDocToolName,
      input: { doc: "ai-assistant" },
    },
    {
      toolCallId: "title",
      toolName: setNetTitleToolName,
      input: { title: "Renamed" },
    },
  ]);

  await waitFor(() => expect(postedResults(panel).size).toBe(2));
  expect(postedResults(panel).get("guide")?.output).toEqual(
    expect.stringContaining(
      "`petrinaut_layout_auto` tool applies layout immediately",
    ),
  );
  expect(postedResults(panel).get("title")?.output).toEqual({
    applied: false,
    reason: "The host application does not provide title editing.",
  });
  expect(panel.failures).toEqual([]);
});

test("a call that fails in the editor posts its failure, not a result, and the error reaches the page's report", async () => {
  const panel = await mountPanel({ automaticTools: hashPetrinautHostTools });
  // Valid input the server would issue, naming an editor this page doesn't show.
  await sendIssuing(panel, "Read the guide", [
    {
      toolCallId: "invalid-doc",
      toolName: "petrinaut_read_guide",
      input: { editor_id: "another-editor", doc: "simulation" },
    },
  ]);

  await waitFor(() => expect(panel.failures).toHaveLength(1));
  expect(postedResults(panel).size).toBe(0);
  expect(
    panel.browser.bodies
      .filter(({ path }) => path.endsWith("/browser-calls/invalid-doc/fail"))
      .map(({ body }) => body),
  ).toEqual([expect.objectContaining({ disposition: "failed" })]);
});

test("Stop aborts a browser call still queued behind a running one before it starts", async () => {
  const held = heldEntityRead();
  const panel = await mountPanel({ automaticTools: [held.tool] });
  await sendIssuing(panel, "Read entities, then the net", [
    { toolCallId: "running-read", ...hashRead },
    { toolCallId: "queued-read", toolName: getLatestNetDefinitionToolName },
  ]);
  await waitFor(() => expect(held.signals).toHaveLength(1));

  fireEvent.click(screen.getByRole("button", { name: "Stop AI response" }));
  await waitFor(() => expect(panel.client()?.aborts).toBe(1));
  await waitFor(() => expect(held.signals[0]?.aborted).toBe(true));
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));

  expect(panel.execute.mock.calls).toEqual([[brunchTools.hashQueryEntities]]);
  expect(postedResults(panel).size).toBe(0);
});

test("ending the session aborts a browser call it is running, and posts no result", async () => {
  const held = heldEntityRead();
  const panel = await mountPanel({ automaticTools: [held.tool] });
  await sendIssuing(panel, "Read entities", [
    { toolCallId: "running-read", ...hashRead },
  ]);
  await waitFor(() => expect(held.signals).toHaveLength(1));
  expect(held.signals[0]?.aborted).toBe(false);

  act(() => panel.end());

  expect(held.signals[0]?.aborted).toBe(true);
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(postedResults(panel).size).toBe(0);
});

/**
 * A checked run calls the host only once it has imported the code check,
 * which brings the TypeScript compiler; the first import takes seconds in CI.
 */
const checkedRunStartTimeout = 15_000;

const experimentRequest: PetrinautExperimentRequest = {
  name: "Chat experiment",
  scenarioId: "scenario-1",
  scenarioParameterValues: {},
  runCount: 8,
  seed: 42,
  dt: 0.1,
  maxTime: 10,
  metricIds: ["metric-1"],
  execution: { mode: "simulate" },
};

const experimentResult: PetrinautExperimentResult = {
  status: "complete",
  experimentId: "experiment-1",
  name: experimentRequest.name,
  runsCompleted: 8,
  metrics: [{ id: "metric-1", label: "Count", value: 12 }],
};

/** An experiment host whose runs report progress, then wait for the test to finish them. */
const heldExperiments = () => {
  const runs: {
    readonly request: PetrinautExperimentRequest;
    readonly signal: NonNullable<
      Parameters<PluginExperiments["run"]>[1]
    >["signal"];
    readonly finish: PromiseWithResolvers<PetrinautExperimentResult>;
  }[] = [];
  const runExperiment = vi.fn<PluginExperiments["run"]>((request, options) => {
    const finish = Promise.withResolvers<PetrinautExperimentResult>();
    runs.push({ request, signal: options?.signal, finish });
    options?.onProgress?.({
      experimentId: "experiment-1",
      name: request.name,
      phase: "running",
      runsCompleted: 3,
      runsTarget: 8,
    });
    options?.signal?.addEventListener("abort", () =>
      finish.resolve({
        ...experimentResult,
        status: "cancelled",
        runsCompleted: 3,
        metrics: [],
      }),
    );
    return finish.promise;
  });
  return { runExperiment, runs };
};

test(
  "an issued experiment shows its progress on its card and posts exactly its one result once it finishes",
  { timeout: 20_000 },
  async () => {
    const host = heldExperiments();
    const panel = await mountPanel({ runExperiment: host.runExperiment });
    await sendIssuing(panel, "Run an experiment", [
      {
        toolCallId: "experiment",
        toolName: createExperimentToolName,
        input: experimentRequest,
      },
    ]);

    const card = await screen.findByRole("region", {
      name: "Experiment: Chat experiment",
    });
    await waitFor(() => expect(host.runExperiment).toHaveBeenCalledOnce(), {
      timeout: checkedRunStartTimeout,
    });
    await waitFor(() =>
      expect(within(card).getByText("3 of 8 runs")).not.toBeNull(),
    );
    expect(postedResults(panel).size).toBe(0);

    await act(async () => host.runs[0]?.finish.resolve(experimentResult));
    await waitFor(() => expect(postedResults(panel).size).toBe(1));
    expect(postedResults(panel).get("experiment")?.output).toEqual(
      experimentResult,
    );
    expect(within(card).getByText("Finished")).not.toBeNull();
    expect(within(card).getByText("12")).not.toBeNull();
  },
);

test(
  "an issued experiment whose metric doesn't compile starts nothing, and posts the errors as its result",
  { timeout: 20_000 },
  async () => {
    const host = heldExperiments();
    const panel = await mountPanel({
      runExperiment: host.runExperiment,
      initial: {
        ...emptyNet,
        places: [{ ...newPlace, id: "queue" }],
        scenarios: [
          {
            id: "scenario-1",
            name: "Base",
            scenarioParameters: [],
            parameterOverrides: {},
            initialState: { type: "per_place", content: { queue: "3" } },
          },
        ],
        metrics: [
          {
            id: "metric-1",
            name: "Count",
            code: "return state.places.Queue.count +;",
          },
        ],
      },
    });
    await sendIssuing(panel, "Run an experiment", [
      {
        toolCallId: "experiment",
        toolName: createExperimentToolName,
        input: experimentRequest,
      },
    ]);

    await waitFor(() => expect(postedResults(panel).size).toBe(1), {
      timeout: checkedRunStartTimeout,
    });
    expect(host.runExperiment).not.toHaveBeenCalled();
    expect(postedResults(panel).get("experiment")?.output).toEqual({
      status: "error",
      experimentId: null,
      name: experimentRequest.name,
      message:
        'The experiment did not start because its code does not compile:\nMetric "Count" did not compile: Expression expected.',
      runsCompleted: 0,
      metrics: [],
    });
  },
);

test(
  "Cancel on an issued experiment's card stops its run, and the cancelled run is its result",
  { timeout: 20_000 },
  async () => {
    const host = heldExperiments();
    const panel = await mountPanel({ runExperiment: host.runExperiment });
    await sendIssuing(panel, "Run an experiment", [
      {
        toolCallId: "experiment",
        toolName: createExperimentToolName,
        input: experimentRequest,
      },
    ]);
    const card = await screen.findByRole("region", {
      name: "Experiment: Chat experiment",
    });
    await waitFor(() => expect(host.runExperiment).toHaveBeenCalledOnce(), {
      timeout: checkedRunStartTimeout,
    });

    fireEvent.click(within(card).getByRole("button", { name: "Cancel" }));

    await waitFor(() =>
      expect(within(card).getByText("Cancelled")).not.toBeNull(),
    );
    expect(host.runs[0]?.signal?.aborted).toBe(true);
    await waitFor(() =>
      expect(postedResults(panel).get("experiment")?.output).toMatchObject({
        status: "cancelled",
      }),
    );
  },
);

test("an experiment issued to another page's turn shows on its card without running here", async () => {
  const host = heldExperiments();
  const panel = await mountPanel({
    runExperiment: host.runExperiment,
    record: {
      messages: [
        userTurn("their-turn", "their-submission", "Run an experiment"),
        reply("their-reply", "their-submission", [
          pendingCall(
            "experiment",
            createExperimentToolName,
            experimentRequest,
          ),
        ]),
      ],
      settlements: [],
    },
  });
  panel.issue("experiment", createExperimentToolName, experimentRequest);

  const card = await screen.findByRole("region", {
    name: "Experiment: Chat experiment",
  });
  await act(() => new Promise((resolve) => setTimeout(resolve, 300)));
  expect(within(card).queryByRole("button", { name: "Cancel" })).toBeNull();
  expect(card.getAttribute("aria-busy")).toBe("false");
  expect(host.runExperiment).not.toHaveBeenCalled();
  // This page never claimed it.
  expect(
    panel.browser.requests.filter((request) =>
      request.includes("/browser-calls/"),
    ),
  ).toEqual([]);
});

test(
  "a run the host rejects leaves its card idle",
  { timeout: 20_000 },
  async () => {
    const host = heldExperiments();
    const panel = await mountPanel({ runExperiment: host.runExperiment });
    await sendIssuing(panel, "Run an experiment", [
      {
        toolCallId: "experiment",
        toolName: createExperimentToolName,
        input: experimentRequest,
      },
    ]);
    const card = await screen.findByRole("region", {
      name: "Experiment: Chat experiment",
    });
    await waitFor(() => expect(host.runExperiment).toHaveBeenCalledOnce(), {
      timeout: checkedRunStartTimeout,
    });

    await act(async () =>
      host.runs[0]?.finish.reject(new Error("Host failed")),
    );

    await waitFor(() => expect(card.getAttribute("aria-busy")).toBe("false"));
    expect(within(card).queryByRole("button", { name: "Cancel" })).toBeNull();
  },
);

test.each([
  {
    name: "Petrinaut's experiment",
    toolName: createExperimentToolName,
    input: experimentRequest,
  },
  {
    name: "HASH's experiment",
    toolName: "petrinaut_create_experiment",
    input: { editor_id: hashProcessEditorId, ...experimentRequest },
  },
])(
  "document lane: a read issued after a running $name posts while the run is outstanding, and the run still posts its result",
  { timeout: 20_000 },
  async ({ toolName, input }) => {
    const host = heldExperiments();
    const panel = await mountPanel({
      runExperiment: host.runExperiment,
      automaticTools: hashPetrinautHostTools,
    });
    await sendIssuing(panel, "Run an experiment, then read the net", [
      { toolCallId: "experiment", toolName, input },
      { toolCallId: "read", toolName: getLatestNetDefinitionToolName },
    ]);
    await waitFor(() => expect(host.runExperiment).toHaveBeenCalledOnce(), {
      timeout: checkedRunStartTimeout,
    });
    await act(() => new Promise((resolve) => setTimeout(resolve, 500)));
    const readWhileRunning = postedResults(panel).has("read");

    await act(async () => host.runs[0]?.finish.resolve(experimentResult));
    await waitFor(() => expect(postedResults(panel).size).toBe(2));
    expect({ readWhileRunning }).toEqual({ readWhileRunning: true });
    expect(postedResults(panel).get("experiment")?.output).toMatchObject({
      status: "complete",
    });
    expect(host.runExperiment).toHaveBeenCalledOnce();
  },
);

const ledgerTab = (activityIdentities?: readonly string[]) => ({
  label: "Ledger",
  content: <p>Ledger body</p>,
  ...(activityIdentities === undefined ? {} : { activityIdentities }),
});

const revisions = (count: number) =>
  Array.from({ length: count }, (_, index) => `revision-${index}`);

test("host tab activity: the first identities are a baseline, repeats count once, the count caps at 9+, and viewing the tab acknowledges it, even while the panel is closed", async () => {
  const panel = await mountPanel({
    assistant: (base) => ({
      ...base,
      primaryLabel: "Chat",
      additionalTab: ledgerTab(["baseline"]),
    }),
  });
  const withActivity = (activityIdentities: readonly string[]) => ({
    ...panel.assistant,
    additionalTab: ledgerTab(activityIdentities),
  });
  expect(screen.queryByText("9+")).toBeNull();

  panel.rerender(withActivity(["baseline", ...revisions(11)]));
  expect(await screen.findByText("9+")).not.toBeNull();
  panel.rerender(withActivity(["baseline", ...revisions(11)]));
  expect(screen.getByText("9+")).not.toBeNull();

  fireEvent.click(screen.getByRole("tab", { name: "Ledger" }));
  await waitFor(() => expect(screen.queryByText("9+")).toBeNull());

  panel.rerender(withActivity(["baseline", "revision-0"]), { isOpen: false });
  panel.rerender(withActivity(["baseline", "revision-0", "closed-revision"]), {
    isOpen: false,
  });
  expect(await screen.findByText("1")).not.toBeNull();
  expect(panel.failures).toEqual([]);
});

test("host tab activity is announced once in a live region that clears after a tick, so the same announcement can fire again", async () => {
  const panel = await mountPanel({
    assistant: (base) => ({
      ...base,
      primaryLabel: "Chat",
      additionalTab: ledgerTab(["baseline"]),
    }),
  });
  const withActivity = (activityIdentities: readonly string[]) => ({
    ...panel.assistant,
    additionalTab: ledgerTab(activityIdentities),
  });

  panel.rerender(withActivity(["baseline", "revision-1"]));
  const announcement = screen.getByText("1 unseen Ledger update");
  expect(announcement.getAttribute("role")).toBe("status");
  await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
  expect(announcement.textContent).toBe("");

  fireEvent.click(screen.getByRole("tab", { name: "Ledger" }));
  fireEvent.click(screen.getByRole("tab", { name: "Chat" }));
  panel.rerender(withActivity(["baseline", "revision-1", "revision-2"]));
  expect(screen.getByText("1 unseen Ledger update")).toBe(announcement);
});

test.each([
  { ending: "completed", shown: "Finished" },
  { ending: "failed", shown: undefined },
] as const)(
  "a turn that ends $ending while the host tab is in view marks the chat tab, until the chat is viewed",
  async ({ ending, shown }) => {
    const panel = await mountPanel({
      assistant: (base) => ({
        ...base,
        primaryLabel: "Chat",
        additionalTab: ledgerTab([]),
      }),
    });
    const messageId = await sendTyped("Continue");
    const turn = userTurn(messageId, "submission-1", "Continue");
    await panel.publish({ messages: [turn], settlements: [] });
    fireEvent.click(screen.getByRole("tab", { name: "Ledger" }));
    const chatTab = screen.getByRole("tab", { name: "Chat" });
    expect(chatTab.querySelector("[data-attention]")).toBeNull();

    await panel.publish({
      messages: [
        turn,
        ...(shown === undefined
          ? []
          : [
              reply("reply-1", "submission-1", [
                { type: "text", text: shown, state: "done" },
              ]),
            ]),
      ],
      settlements: [{ submissionId: "submission-1", outcome: ending }],
    });

    await waitFor(() =>
      expect(chatTab.querySelector("[data-attention]")).not.toBeNull(),
    );
    fireEvent.click(chatTab);
    await waitFor(() =>
      expect(chatTab.querySelector("[data-attention]")).toBeNull(),
    );
  },
);

test("a host control's Stop, pressed behind the host tab, asks the server to stop, shows the stop and marks the chat", async () => {
  const contexts: PetrinautAiComposerControlContext[] = [];
  const stops: Promise<void>[] = [];
  const panel = await mountPanel({
    assistant: (base) => ({
      ...base,
      primaryLabel: "Chat",
      additionalTab: ledgerTab([]),
      renderComposerControl: (context) => {
        contexts.push(context);
        return (
          <button type="button" onClick={() => stops.push(context.stop())}>
            Stop from host control
          </button>
        );
      },
    }),
  });
  const messageId = await sendTyped("Start a long response");
  const turn = userTurn(messageId, "submission-1", "Start a long response");
  const partial = reply("reply-1", "submission-1", [
    { type: "text", text: "Partial response", state: "streaming" },
  ]);
  await panel.publish({ messages: [turn, partial], settlements: [] });
  await screen.findByText("Partial response");
  fireEvent.click(screen.getByRole("tab", { name: "Ledger" }));

  fireEvent.click(
    screen.getByRole("button", { name: "Stop from host control" }),
  );

  await waitFor(() => expect(panel.client()?.aborts).toBe(1));
  await panel.publish({
    messages: [turn, partial],
    settlements: [{ submissionId: "submission-1", outcome: "aborted" }],
  });
  await act(async () => {
    await Promise.all(stops);
  });
  expect(stops).toHaveLength(1);
  fireEvent.click(screen.getByRole("tab", { name: "Chat" }));
  expect(await screen.findByText("Response stopped")).not.toBeNull();
  expect(contexts.at(-1)).toMatchObject({ status: "ready", stopped: true });
  fireEvent.click(screen.getByRole("tab", { name: "Ledger" }));
  fireEvent.click(screen.getByRole("tab", { name: "Chat" }));
  expect(panel.failures).toEqual([]);
});

test.each([
  { canClearMessages: false, disabled: true },
  { canClearMessages: true, disabled: false },
])(
  "New conversation is disabled exactly where the host says the conversation may not be cleared (canClearMessages $canClearMessages)",
  async ({ canClearMessages, disabled }) => {
    await mountPanel({
      assistant: (base) => ({
        ...base,
        canClearMessages,
        onClearMessages: () => {},
      }),
      record: {
        messages: [
          userTurn("turn-1", "submission-1", "Hello"),
          reply("reply-1", "submission-1", [
            { type: "text", text: "Hi there", state: "done" },
          ]),
        ],
        settlements: [{ submissionId: "submission-1", outcome: "completed" }],
      },
    });
    const button = await screen.findByRole<HTMLButtonElement>("button", {
      name: "New conversation",
    });
    expect(button.disabled).toBe(disabled);
  },
);

const reconnect = () =>
  fireEvent.click(screen.getByRole("button", { name: "Reconnect" }));

test.each([
  ["kept", { messages: [], settlements: [] }],
  ["never received", undefined],
] as const)(
  "a send admitted before its conversation failed, its history %s, stays shown after Stop and gets its reply by Reconnect, sent once",
  async (_case, record) => {
    const panel = await mountPanel(
      record === undefined ? {} : { record: { messages: [], settlements: [] } },
    );
    const client = panel.client();
    if (client === undefined) throw new Error("The panel built no client.");
    const messageId = await sendTyped("Add a queue");
    await waitFor(() =>
      expect(panel.session.source.getView().mayStop).toBe(true),
    );
    act(() =>
      flue.trouble(client.url, { phase: "error", error: new Error("Cut") }),
    );
    const status = () =>
      screen
        .queryAllByRole("status")
        .map(({ textContent }) => textContent)
        .find((text) => text.includes("can no longer follow"));
    await waitFor(() => expect(status()).toBeDefined());

    // The server is still failing: Stop, then Reconnect, change nothing shown.
    act(() => panel.session.source.actions.stop());
    await waitFor(() => expect(client.aborts).toBe(1));
    await waitFor(() => expect(status()).toBeDefined());
    const refreshed = client.refreshes;
    reconnect();
    expect(client.refreshes).toBe(refreshed + 1);
    await waitFor(() => expect(status()).toBeDefined());
    expect(screen.getByText("Add a queue")).toBeTruthy();

    // The server recovers; only Reconnect shows it.
    act(() => flue.trouble(client.url, undefined));
    await panel.publish({
      messages: [
        userTurn(messageId, "submission-1", "Add a queue"),
        reply("reply-1", "submission-1", [
          { type: "text", text: "A queue it is.", state: "done" },
        ]),
      ],
      settlements: [
        { submissionId: "submission-1", outcome: "completed", timestamp: "t" },
      ],
    });
    expect(status()).toBeDefined();
    expect(screen.queryByText("A queue it is.")).toBeNull();
    reconnect();
    await screen.findByText("A queue it is.");
    expect(status()).toBeUndefined();
    expect(screen.getAllByText("Add a queue")).toHaveLength(1);
    expect(flue.sends).toHaveLength(1);
    expect(client.observations).toHaveLength(1);
  },
);

test("a prompt chip clicked twice sends its prompt once", async () => {
  await mountPanel({ initial: { ...emptyNet, places: [newPlace] } });
  const chip = screen.getByRole("button", { name: /Suggest improvements/u });

  fireEvent.click(chip);
  fireEvent.click(chip);

  await waitFor(() => expect(flue.sends).toHaveLength(1));
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(flue.sends).toHaveLength(1);
});

test("the empty-net prompt's text goes out once, and only once the panel is open", async () => {
  const panel = await mountPanel({
    isOpen: false,
    initialMessage: "Build a queue",
    assistant: (base) => base,
  });
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(flue.sends).toHaveLength(0);

  panel.rerender(panel.assistant, { isOpen: true });
  await waitFor(() => expect(flue.sends).toHaveLength(1));
  panel.rerender({ ...panel.assistant }, { isOpen: true });
  await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
  expect(flue.sends).toHaveLength(1);
});

test("Retry sends the answer's prompt again as one new message and keeps the draft", async () => {
  await mountPanel({
    record: {
      messages: [
        userTurn("user-1", "submission-0", "Add a queue"),
        reply("reply-1", "submission-0", [
          { type: "text", text: "A queue it is.", state: "done" },
        ]),
      ],
      settlements: [{ submissionId: "submission-0", outcome: "completed" }],
    },
  });
  await screen.findByText("A queue it is.");
  await replaceComposerText(textbox(), "My draft");

  fireEvent.click(screen.getByRole("button", { name: "Retry answer" }));

  await waitFor(() => expect(flue.sends).toHaveLength(1));
  await waitFor(() =>
    expect(screen.getAllByText("Add a queue")).toHaveLength(2),
  );
  expect(sentMessageId(0)).not.toBe("user-1");
  expect(await readComposerText()).toBe("My draft");
});

const closedCall = (toolCallId: string, toolName: string, input: unknown) =>
  ({
    type: "dynamic-tool",
    toolCallId,
    toolName,
    state: "output-available",
    input,
    output: { status: "recorded" },
  }) as RecordPart;

const arrivals = {
  kind: "choose",
  label: "Arrivals",
  text: "How do jobs arrive?",
  options: [{ label: "In batches" }, { label: "One at a time" }],
};

const shifts = {
  kind: "choose",
  label: "Shifts",
  text: "Does the night shift run?",
  options: [{ label: "Yes" }, { label: "No" }],
};

/** A finished reply that asks `questions`, named by the `index` of its turn. */
const askingReply = (index: number, questions: readonly unknown[]) =>
  reply(`reply-${index}`, `submission-${index}`, [
    { type: "text", text: `Questions ${index}.`, state: "done" },
    closedCall(`offer-${index}`, brunchTools.offerAnswers, { questions }),
    closedCall(`commit-${index}`, brunchTools.ledgerCommit, {
      entries: [],
      endTurn: true,
    }),
  ]);

/** A settled record whose latest reply asks `questions`. */
const askedRecord = (questions: readonly unknown[]) => ({
  messages: [
    userTurn("user-0", "submission-0", "Ask me"),
    askingReply(0, questions),
  ],
  settlements: [
    { submissionId: "submission-0", outcome: "completed" as const },
  ],
});

/** Picks a docked option, which writes it to the composer. */
const pickAnswer = async (label: string) => {
  fireEvent.click(await screen.findByRole("button", { name: label }));
  await waitFor(async () => expect(await readComposerText()).toBe(label));
};

test("an answer picked in the dock goes out as one new message and leaves the composer", async () => {
  await mountPanel({ record: askedRecord([arrivals]) });
  await pickAnswer("In batches");

  fireEvent.click(screen.getByRole("button", { name: "Send message" }));

  await waitFor(() => expect(flue.sends).toHaveLength(1));
  await waitFor(() =>
    expect(
      document.querySelector(
        `[data-role="user"][data-message-id="${sentMessageId(0)}"]`,
      )?.textContent,
    ).toContain("In batches"),
  );
  expect(await readComposerText()).toBe("");
});

test("several docked answers go out once as one message, and the next question finds the composer empty", async () => {
  const panel = await mountPanel({ record: askedRecord([arrivals, shifts]) });
  await pickAnswer("In batches");
  fireEvent.click(
    screen.getByRole("button", { name: "Continue to next question" }),
  );
  await pickAnswer("Yes");
  expect(flue.sends).toHaveLength(0);

  const sendAnswers = screen.getByRole("button", { name: "Send answers" });
  fireEvent.click(sendAnswers);
  fireEvent.click(sendAnswers);

  await waitFor(() => expect(flue.sends).toHaveLength(1));
  const composed = "1. Arrivals: In batches\n2. Shifts: Yes";
  expect(panel.session.source.getView().messages.at(-1)).toMatchObject({
    id: sentMessageId(0),
    parts: [{ type: "text", text: composed }],
  });
  await panel.publish({
    messages: [
      ...askedRecord([arrivals, shifts]).messages,
      userTurn(sentMessageId(0), "submission-1", composed),
      askingReply(1, [arrivals]),
    ],
    settlements: [
      { submissionId: "submission-0", outcome: "completed" },
      { submissionId: "submission-1", outcome: "completed" },
    ],
  });
  await screen.findByRole("button", { name: "In batches" });
  expect(await readComposerText()).toBe("");
  expect(flue.sends).toHaveLength(1);
});

test("a draft typed while docked answers are being sent survives their admission and the turn they start", async () => {
  const panel = await mountPanel({ record: askedRecord([arrivals, shifts]) });
  await pickAnswer("In batches");
  fireEvent.click(
    screen.getByRole("button", { name: "Continue to next question" }),
  );
  await pickAnswer("Yes");
  const held = flue.holdNextSend();
  fireEvent.click(screen.getByRole("button", { name: "Send answers" }));
  await waitFor(() => expect(flue.sends).toHaveLength(1));

  await focusComposerAtEnd(textbox());
  await typeInComposer(textbox(), "One more thing");
  expect(await readComposerText()).toBe("One more thing");

  await act(async () => held.release());
  // The page runs a call only in a submission whose admission it has.
  const asked = askedRecord([arrivals, shifts]);
  const answered = [
    ...asked.messages,
    userTurn(
      sentMessageId(0),
      "submission-1",
      "1. Arrivals: In batches\n2. Shifts: Yes",
    ),
  ];
  panel.issue("read-1", getLatestNetDefinitionToolName);
  await panel.publish({
    messages: [
      ...answered,
      reply("reply-1", "submission-1", [
        pendingCall("read-1", getLatestNetDefinitionToolName),
      ]),
    ],
    settlements: asked.settlements,
  });
  await waitFor(() => expect(postedResults(panel).size).toBe(1));
  expect(await readComposerText()).toBe("One more thing");

  await panel.publish({
    messages: [...answered, askingReply(1, [arrivals])],
    settlements: [
      { submissionId: "submission-0", outcome: "completed" },
      { submissionId: "submission-1", outcome: "completed" },
    ],
  });
  await screen.findByRole("button", { name: "In batches" });
  expect(await readComposerText()).toBe("One more thing");
  expect(flue.sends).toHaveLength(1);
});

/** A host control that reports a running experiment while it is mounted. */
const RunningExperiment = ({
  reportExperimentRunning,
}: PetrinautAiComposerControlContext) => {
  useEffect(() => reportExperimentRunning?.(true), [reportExperimentRunning]);
  return null;
};

test("a host control's running experiment marks the composer until the control unmounts", async () => {
  const panel = await mountPanel({
    assistant: (base) => ({
      ...base,
      renderComposerControl: (context) => <RunningExperiment {...context} />,
    }),
  });
  await screen.findByText("Experiment running");

  panel.rerender({ ...panel.assistant, renderComposerControl: () => null });

  await waitFor(() =>
    expect(screen.queryByText("Experiment running")).toBeNull(),
  );
});

test("an older experiment report's cleanup cannot clear a newer report", async () => {
  let controls: PetrinautAiComposerControlContext | undefined;
  await mountPanel({
    assistant: (base) => ({
      ...base,
      renderComposerControl: (context) => {
        controls = context;
        return null;
      },
    }),
  });
  let clearFirst: (() => void) | undefined;
  let clearSecond: (() => void) | undefined;
  act(() => {
    clearFirst = controls?.reportExperimentRunning?.(true);
  });
  act(() => {
    clearSecond = controls?.reportExperimentRunning?.(true);
  });
  act(() => clearFirst?.());
  expect(screen.queryByText("Experiment running")).not.toBeNull();
  act(() => clearSecond?.());
  expect(screen.queryByText("Experiment running")).toBeNull();
});

test(
  "a HASH experiment issued to this page marks the composer while it runs",
  { timeout: 20_000 },
  async () => {
    const host = heldExperiments();
    const panel = await mountPanel({
      runExperiment: host.runExperiment,
      automaticTools: hashPetrinautHostTools,
    });
    await sendIssuing(panel, "Run an experiment", [
      {
        toolCallId: "experiment",
        toolName: "petrinaut_create_experiment",
        input: { editor_id: hashProcessEditorId, ...experimentRequest },
      },
    ]);
    await waitFor(() => expect(host.runExperiment).toHaveBeenCalledOnce(), {
      timeout: checkedRunStartTimeout,
    });
    await screen.findByText("Experiment running");

    await act(async () => host.runs[0]?.finish.resolve(experimentResult));

    await waitFor(() => expect(postedResults(panel).size).toBe(1));
    await waitFor(() =>
      expect(screen.queryByText("Experiment running")).toBeNull(),
    );
  },
);
