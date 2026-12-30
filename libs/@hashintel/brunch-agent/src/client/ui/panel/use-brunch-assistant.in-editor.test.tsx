/** @vitest-environment jsdom */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useMemo } from "react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import {
  createJsonDocHandle,
  type SDCPN,
  type PetrinautDocHandle,
} from "@hashintel/petrinaut-core";
import { ErrorTrackerContext } from "@hashintel/petrinaut/react";
import { Petrinaut } from "@hashintel/petrinaut/ui";

import { replaceComposerText } from "../../../testing/composer-field";
import {
  InProcessLspWorker,
  NoopResizeObserver,
  preloadMonaco,
} from "../../../testing/petrinaut-jsdom";
import {
  createCanonicalPetrinautHostTools,
  EMPTY_CANONICAL_PETRINAUT_REPLAY,
} from "../../hosts/petrinaut/brunch-petrinaut-tools";
import {
  brunchEvaluationConversationIdFrom,
  ordinaryConstructionConversationIdFrom,
} from "../../hosts/petrinaut/document-conversation";
import { BrunchProvider } from "./brunch-provider";
import { brunchPlugin } from "./editor-api-plugin";

import type { FlueClient, FlueConversationState } from "@flue/sdk";

await vi.hoisted(async () => {
  const { installPetrinautDomShims } =
    await import("../../../testing/petrinaut-jsdom");
  installPetrinautDomShims();
});
const fixture = vi.hoisted(() => ({ client: null as FlueClient | null }));
vi.mock(
  "@hashintel/petrinaut-core/workers/monte-carlo",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@hashintel/petrinaut-core/workers/monte-carlo")
      >();
    return {
      ...actual,
      createMonteCarloWorker: actual.createInProcessMonteCarloWorker,
    };
  },
);
vi.mock("@flue/sdk", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@flue/sdk")>()),
  createFlueClient: () => {
    if (!fixture.client) throw new Error("Missing test Flue client");
    return fixture.client;
  },
}));

const highlighterLoads = vi.hoisted(() => ({ count: 0 }));
vi.mock("../chat/markdown/code-highlighter", async (importOriginal) => {
  highlighterLoads.count += 1;
  return importOriginal();
});

const HookPanel = ({ handle }: { handle: PetrinautDocHandle }) => {
  const session = useMemo(
    () => ({
      actorKey: "test-owner",
      chatEndpoint: "/agents/petrinaut",
      openDocument: {
        documentId: "document",
        editor: { handle, readTitle: () => "Queue" },
      },
      voice: { enabled: false, realtime: false },
      interviewBudget: {
        enabled: false,
        level: "off" as const,
        setLevel: () => {},
      },
      words: { enabled: false },
    }),
    [handle],
  );
  return (
    <BrunchProvider session={session}>
      <Petrinaut handle={handle} plugins={[brunchPlugin]} />
    </BrunchProvider>
  );
};

beforeAll(preloadMonaco, 30_000);
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  // A lazy language-server import may finish after unmount; retain the Worker
  // stand-in until Vitest disposes this isolated file's jsdom environment.
});

test("the shared Brunch hook and editor panel offer no demo starters by default", async () => {
  vi.stubGlobal("Worker", InProcessLspWorker);
  vi.stubGlobal("ResizeObserver", NoopResizeObserver);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ available: false })),
  );
  const absentSnapshot = {
    phase: "absent" as const,
    conversation: undefined,
    offset: undefined,
    error: undefined,
  };
  fixture.client = {
    observe: () => ({
      close: vi.fn(),
      getSnapshot: () => absentSnapshot,
      refresh: vi.fn(),
      subscribe: () => () => undefined,
    }),
  } as unknown as FlueClient;
  const handle = createJsonDocHandle({
    id: "document",
    initial: {
      places: [],
      transitions: [],
      types: [],
      differentialEquations: [],
    },
  });
  render(<HookPanel handle={handle} />);
  fireEvent.click(
    await screen.findByRole("button", { name: "Show AI assistant" }),
  );
  const panel = await screen.findByRole("complementary", {
    name: "AI assistant",
  });
  await screen.findByRole("textbox", { name: "Message AI assistant" });
  expect(panel.querySelector("[data-prompt-chips]")).toBeNull();
  expect(panel.textContent).not.toMatch(/Supply chain|Epidemic|Surprise me/u);
});

test("the shared Brunch hook and editor panel draw code plain and never load the highlighter by default", async () => {
  vi.stubGlobal("Worker", InProcessLspWorker);
  vi.stubGlobal("ResizeObserver", NoopResizeObserver);
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => Response.json({ available: false })),
  );
  const conversation = {
    conversationId: brunchEvaluationConversationIdFrom(
      ordinaryConstructionConversationIdFrom("document"),
    ),
    settlements: [],
    messages: [
      {
        id: "assistant-code",
        display: "visible",
        role: "assistant",
        purpose: "assistant",
        parts: [{ type: "text", text: "```ts\nconst a = 1;\n```" }],
      },
    ],
  } as unknown as FlueConversationState;
  const liveSnapshot = {
    phase: "live" as const,
    conversation,
    offset: "1",
    error: undefined,
  };
  fixture.client = {
    history: async () => conversation,
    observe: () => ({
      close: vi.fn(),
      getSnapshot: () => liveSnapshot,
      refresh: vi.fn(),
      subscribe: () => () => undefined,
    }),
  } as unknown as FlueClient;
  const handle = createJsonDocHandle({
    id: "document",
    initial: {
      places: [],
      transitions: [],
      types: [],
      differentialEquations: [],
    },
  });
  render(<HookPanel handle={handle} />);
  fireEvent.click(
    await screen.findByRole("button", { name: "Show AI assistant" }),
  );
  const panel = await screen.findByRole("complementary", {
    name: "AI assistant",
  });
  const code = await waitFor(() => {
    const element = panel.querySelector('[data-answer="brunch"] pre > code');
    expect(element).not.toBeNull();
    return element!;
  });
  // Give a highlighter load the chance to start and land.
  await new Promise((resolve) => {
    setTimeout(resolve, 100);
  });

  expect(code.textContent).toBe("const a = 1;\n");
  expect(code.querySelector("span")).toBeNull();
  expect(highlighterLoads.count).toBe(0);
});

const definition: SDCPN = {
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
  scenarios: [
    {
      id: "baseline",
      name: "Baseline",
      scenarioParameters: [],
      parameterOverrides: {},
      initialState: { type: "per_place", content: {} },
    },
  ],
  metrics: [{ id: "throughput", name: "Throughput", code: "return 1;" }],
};
const proposal = {
  experiment: {
    name: "Baseline trial",
    scenarioId: "baseline",
    scenarioParameterValues: {},
    runCount: 20,
    seed: 42,
    dt: 1,
    maxTime: 1,
    metricIds: ["throughput"],
    execution: { mode: "simulate" as const },
  },
  declarations: [
    {
      subject: "result",
      statement: "Twenty runs do not establish a guarantee.",
    },
  ],
  unsupported: [],
};

test.each(["Dismiss", "Run"] as const)(
  "the real Brunch hook panel settles a host-authorized draft in band; %s stays out of Flue",
  async (action) => {
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
    // Only the browser Worker boundary is emulated; Petrinaut and its assistant panel are real.
    vi.stubGlobal("Worker", InProcessLspWorker);
    vi.stubGlobal("ResizeObserver", NoopResizeObserver);
    const stored = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      get length() {
        return stored.size;
      },
      clear: () => stored.clear(),
      getItem: (key: string) => stored.get(key) ?? null,
      key: (index: number) => [...stored.keys()][index] ?? null,
      removeItem: (key: string) => stored.delete(key),
      setItem: (key: string, value: string) => stored.set(key, value),
    } satisfies Storage);
    const baseId = ordinaryConstructionConversationIdFrom("document");
    const binding = {
      conversationId: brunchEvaluationConversationIdFrom(baseId),
      documentId: "document",
    };
    const handle = createJsonDocHandle({
      id: binding.documentId,
      initial: definition,
    });
    const host = createCanonicalPetrinautHostTools({
      handle,
      readTitle: () => "Queue",
      replayReadiness: {
        status: "ready",
        replay: EMPTY_CANONICAL_PETRINAUT_REPLAY,
      },
    });
    const read = host.tools.find(
      (tool) => tool.toolName === "getLatestNetDefinition",
    );
    if (!read) throw new Error("No canonical read");
    const readOutput = read.execute({
      input: {},
      toolCallId: "read-1",
      handle,
      // A read edits nothing, renames nothing and runs nothing: of the
      // document it takes the imports alone, and this one has none.
      edit: {} as never,
      document: { imports: { get: () => new Map() } } as never,
      experiments: {} as never,
      readDiagnosticsContext: async () => "",
      signal: new AbortController().signal,
    });
    const readMetadata = host.clientToolResultMetadataFor("read-1", readOutput);
    let history: FlueConversationState = {
      conversationId: binding.conversationId,
      settlements: [],
      messages: [
        {
          id: "assistant-read",
          display: "visible",
          role: "assistant",
          purpose: "assistant",
          parts: [
            {
              type: "dynamic-tool",
              toolCallId: "read-1",
              toolName: "getLatestNetDefinition",
              state: "output-available",
              input: {},
              output: {
                brunchBrowserResult: true,
                output: readOutput,
                metadata: readMetadata,
              },
            },
          ],
        },
      ],
    } as FlueConversationState;
    const agentUrl = "http://local.test/agents/petrinaut/instance";
    const draftCallUrl = `${agentUrl}/browser-calls/draft-1`;
    // The server awaits the draft in band: the stream pauses until the browser
    // claims the issued call and posts its preparation.
    const draftResult = Promise.withResolvers<{
      output: { status: string };
    }>();
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>(async (url, init) => {
        const target = typeof url === "string" ? url : "";
        if (target.startsWith(`${draftCallUrl}?binding=`))
          return Response.json({
            capability: "capability",
            binding: new URL(target).searchParams.get("binding"),
            toolName: "draft_petrinaut_experiment",
            input: proposal,
          });
        if (target === draftCallUrl && typeof init?.body === "string") {
          draftResult.resolve(
            JSON.parse(init.body) as { output: { status: string } },
          );
          return Response.json({ settled: true });
        }
        if (target === "/api/voice/config")
          return Response.json({ available: false });
        if (target.includes("/live-tool-inputs")) {
          const signal = init?.signal;
          return new Promise<Response>((_resolve, reject) => {
            signal?.addEventListener("abort", () => reject(signal.reason), {
              once: true,
            });
          });
        }
        throw new Error(`Unexpected fetch ${target}`);
      }),
    );
    const draftMessage = {
      id: "assistant-draft",
      display: "visible",
      role: "assistant",
      purpose: "assistant",
      submissionId: "submission-1",
      parts: [
        {
          type: "dynamic-tool",
          toolCallId: "draft-1",
          toolName: "draft_petrinaut_experiment",
          state: "input-available",
          input: proposal,
        },
      ],
    };
    const listeners = new Set<() => void>();
    let snapshot = {
      phase: "live" as const,
      conversation: history,
      offset: "1",
      error: undefined,
    };
    const publish = (next: FlueConversationState) => {
      history = next;
      snapshot = {
        phase: "live" as const,
        conversation: history,
        offset: "1",
        error: undefined,
      };
      for (const listener of listeners) listener();
    };
    let submissionCount = 0;
    const send = vi.fn<FlueClient["send"]>(async () => {
      const submissionId = `submission-${++submissionCount}`;
      if (submissionId === "submission-1") {
        // Flue history carries the in-flight call while its tool runs.
        const prior = history.messages;
        queueMicrotask(() => {
          publish({
            ...history,
            messages: [...prior, draftMessage],
          } as FlueConversationState);
        });
        void draftResult.promise.then((settled) => {
          const output = {
            brunchBrowserResult: true,
            output: settled.output,
          };
          publish({
            ...history,
            settlements: [
              ...history.settlements,
              { submissionId, outcome: "completed" },
            ],
            messages: [
              ...prior,
              {
                ...draftMessage,
                parts: [
                  {
                    ...draftMessage.parts[0],
                    state: "output-available",
                    output,
                  },
                  {
                    type: "text",
                    text: "Draft prepared, not run.",
                    state: "done",
                  },
                ],
              },
            ],
          } as FlueConversationState);
        });
      }
      return {
        submissionId,
        uid: "uid",
        offset: "1",
        streamUrl: "http://local.test/stream",
      };
    });
    const client = {
      url: agentUrl,
      history: async () => history,
      send,
      abort: vi.fn(async () => ({ aborted: true })),
      observe: () => ({
        close() {
          listeners.clear();
        },
        getSnapshot: () => snapshot,
        refresh() {},
        subscribe: (listener: () => void) => {
          listeners.add(listener);
          return () => listeners.delete(listener);
        },
      }),
    } as unknown as FlueClient;
    fixture.client = client;
    render(
      <ErrorTrackerContext value={{ captureException: vi.fn() }}>
        <HookPanel handle={handle} />
      </ErrorTrackerContext>,
    );
    const showPanel = await screen.findByRole("button", {
      name: "Show AI assistant",
    });
    fireEvent.click(showPanel);
    const composer = await screen.findByRole("textbox", {
      name: "Message AI assistant",
    });
    await replaceComposerText(composer, "Draft a baseline experiment.");
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    const card = await screen.findByRole("region", {
      name: "Drafted experiment",
    });
    await waitFor(() =>
      expect(card.getAttribute("data-draft-status")).not.toBe(
        "Preparing draft",
      ),
    );
    expect(card.textContent).toContain(
      "Drafted — not run · not saved with the document",
    );
    expect(
      screen.queryByRole("button", { name: /active Monte Carlo simulation/u }),
    ).toBeNull();
    // The preparation settles the issued call; no continuation signal is sent.
    expect((await draftResult.promise).output).toMatchObject({
      status: "drafted",
    });
    await screen.findByText("Draft prepared, not run.");
    expect(send).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: action }));
    if (action === "Dismiss") {
      expect(card.getAttribute("data-draft-status")).toBe("Dismissed");
      expect(
        screen.queryByRole("button", {
          name: /active Monte Carlo simulation/u,
        }),
      ).toBeNull();
      expect(send).toHaveBeenCalledTimes(1);
    } else {
      // The run is a real 20-run Monte Carlo experiment, slower on CI runners.
      await screen.findByText("Finished", {}, { timeout: 15_000 });
      expect(card.isConnected).toBe(false);
      expect(screen.getByText("20 runs")).not.toBeNull();
      // Only the finished run's result follow-up starts another turn.
      await waitFor(() => expect(send).toHaveBeenCalledTimes(2), {
        timeout: 15_000,
      });
    }
  },
  30_000,
);
