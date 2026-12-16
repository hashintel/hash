// @vitest-environment jsdom
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import { setProvider } from "@flue/runtime";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

import { loadBuiltBrunchApplication } from "@apps/brunch-agent/testing/load-built-application";
import { assistantSelectionStorageKey } from "@apps/petrinaut-website/src/main/app/local-storage-demo/assistant-selection";
import {
  forgetTabRepo,
  tabRepo,
} from "@apps/petrinaut-website/src/main/app/local-storage-demo/documents/automerge/testing/memory-tab-repo";
import { LocalStorageDemoApp } from "@apps/petrinaut-website/src/main/app/local-storage-demo/local-storage-demo-app";
import { clientToolHistoryFrom } from "@hashintel/brunch-agent";
import {
  InProcessLspWorker,
  NoopResizeObserver,
  preloadMonaco,
} from "@hashintel/brunch-agent/testing/petrinaut-jsdom";
import { documentRevisionOf } from "@hashintel/brunch-agent/ui";
import { toPetrinautId } from "@hashintel/petrinaut-core";

import type { FlueClient } from "@flue/sdk";
import type { PetrinautDocHandle, SDCPN } from "@hashintel/petrinaut-core";
import type { ComponentProps } from "react";

await vi.hoisted(async () => {
  const { installPetrinautDomShims } =
    await import("@hashintel/brunch-agent/testing/petrinaut-jsdom");
  installPetrinautDomShims();
});

const fixture = vi.hoisted(() => ({
  fetch: null as typeof fetch | null,
  client: null as FlueClient | null,
  handle: null as PetrinautDocHandle | null,
}));
vi.mock("@flue/sdk", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@flue/sdk")>();
  return {
    ...actual,
    createFlueClient: (
      options: Parameters<typeof actual.createFlueClient>[0],
    ) => {
      const client = actual.createFlueClient(options);
      // The server's own in-process history client passes its own fetch.
      if (options.fetch === undefined) fixture.client = client;
      return client;
    },
  };
});
vi.mock("@hashintel/petrinaut/ui", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@hashintel/petrinaut/ui")>();
  return {
    ...actual,
    Petrinaut: (props: ComponentProps<typeof actual.Petrinaut>) => {
      fixture.handle = props.handle;
      return <actual.Petrinaut {...props} />;
    },
  };
});
vi.mock(
  "@apps/petrinaut-website/src/main/app/local-storage-demo/brunch-preview-config",
  () => ({
    resolveBrunchPreviewConfig: () => ({
      chatEndpoint: "/agents/petrinaut",
      isBrunchConfigured: true,
    }),
  }),
);
vi.mock(
  "@apps/petrinaut-website/src/main/app/local-storage-demo/brunch-actor-key",
  () => ({
    getOrCreateBrunchActorKey: () => "test-owner",
  }),
);

// jsdom has no IndexedDB: the open net's Automerge repo is kept in memory.
vi.mock(
  "@apps/petrinaut-website/src/main/app/local-storage-demo/documents/automerge/tab-repo",
  () =>
    import("@apps/petrinaut-website/src/main/app/local-storage-demo/documents/automerge/testing/memory-tab-repo"),
);

const originalFetch = globalThis.fetch;
beforeAll(async () => {
  await preloadMonaco();
  // The panel reaches Brunch through its Flue client and its browser-call and
  // live-tool requests alike; all of them go to the built app in process.
  globalThis.fetch = (resource, options) => {
    const request =
      resource instanceof Request ? resource : new Request(resource, options);
    if (
      fixture.fetch &&
      new URL(request.url).pathname.startsWith("/agents/petrinaut/")
    )
      return fixture.fetch(request);
    return Promise.reject(new Error("External fetch forbidden"));
  };
  vi.stubGlobal("ResizeObserver", NoopResizeObserver);
  vi.stubGlobal("Worker", InProcessLspWorker);
}, 30_000);
afterEach(() => {
  cleanup();
  forgetTabRepo();
  fixture.handle = null;
  localStorage.clear();
});
afterAll(() => {
  globalThis.fetch = originalFetch;
});

const initialDefinition: SDCPN = {
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
};
const scenario = {
  id: "baseline",
  name: "Baseline",
  scenarioParameters: [],
  parameterOverrides: {},
  initialState: { type: "per_place" as const, content: {} },
};
const metric = { id: "throughput", name: "Throughput", code: "return 1;" };

test("real panel scenario and metric add/update/remove calls produce persisted revisions and a Brunch continuation", async () => {
  process.env.BRUNCH_CHAT_MODEL = "openai/faux-model";
  process.env.BRUNCH_CHAT_THINKING = "medium";
  process.env.BRUNCH_DEV_DB_PATH = ":memory:";
  // Scripted turns here end without a commit; the commit check has its own test.
  process.env.BRUNCH_COMMIT_CHECK = "false";
  process.env.OTEL_SDK_DISABLED = "true";
  const faux = fauxProvider({
    provider: "openai",
    models: [{ id: "faux-model", reasoning: true }],
  });
  faux.setResponses([
    // A change starts only from a view of the net in the model's context.
    fauxAssistantMessage(
      [fauxToolCall("readNetOutline", {}, { id: "outline-call" })],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage(
      [fauxToolCall("addScenario", scenario, { id: "scenario-call" })],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage(
      [fauxToolCall("addMetric", metric, { id: "metric-call" })],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage(
      [
        fauxToolCall(
          "updateScenario",
          { scenarioId: scenario.id, update: { name: "UpdatedBaseline" } },
          { id: "update-scenario-call" },
        ),
      ],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage(
      [
        fauxToolCall(
          "updateMetric",
          { metricId: metric.id, update: { name: "UpdatedThroughput" } },
          { id: "update-metric-call" },
        ),
      ],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage(
      [
        fauxToolCall(
          "removeScenario",
          { scenarioId: scenario.id },
          { id: "remove-scenario-call" },
        ),
      ],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage(
      [
        fauxToolCall(
          "removeMetric",
          { metricId: metric.id },
          { id: "remove-metric-call" },
        ),
      ],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage([
      fauxText("All six scenario and metric tools returned."),
    ]),
  ]);
  const server = await loadBuiltBrunchApplication();
  setProvider(faux.provider);
  fixture.fetch = async (input, init) =>
    server.fetch(input instanceof Request ? input : new Request(input, init));
  const documentId = toPetrinautId("net-1");
  const initialRevisionId = "initial-revision";
  let unmount = () => {};
  try {
    localStorage.setItem(assistantSelectionStorageKey, "brunch");
    localStorage.setItem(
      "petrinaut:plugin:website.walkthrough",
      JSON.stringify({ showOnInit: false }),
    );
    localStorage.setItem(
      "petrinaut-sdcpn",
      JSON.stringify({
        [documentId]: {
          id: documentId,
          revisionId: initialRevisionId,
          title: "Queue",
          sdcpn: initialDefinition,
          lastUpdated: new Date(0).toISOString(),
        },
      }),
    );
    ({ unmount } = render(
      <LocalStorageDemoApp
        netId={documentId}
        onOpenNet={() => {}}
        search={{}}
        onSearchChange={() => {}}
      />,
    ));
    const showPanel = await screen.findByRole("button", {
      name: "Show AI assistant",
    });
    const handle = fixture.handle;
    if (!handle)
      throw new Error("The real editor did not receive a document handle");
    const openedDefinition = handle.doc();
    if (!openedDefinition)
      throw new Error("The real editor opened without a document");
    const initialRevision = documentRevisionOf(openedDefinition);
    const changes: {
      revision: string;
      scenarios: { id: string; name: string }[];
      metrics: { id: string; name: string }[];
    }[] = [];
    const unsubscribe = handle.subscribe((event) =>
      changes.push({
        revision: documentRevisionOf(event.next),
        scenarios:
          event.next.scenarios?.map(({ id, name }) => ({ id, name })) ?? [],
        metrics:
          event.next.metrics?.map(({ id, name }) => ({ id, name })) ?? [],
      }),
    );
    fireEvent.click(showPanel);
    const composer = await screen.findByRole<HTMLTextAreaElement>("textbox", {
      name: "Message AI assistant",
    });
    fireEvent.change(composer, {
      target: { value: "Create a baseline scenario and throughput metric." },
    });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));
    // The first removal asks once; Always allow covers the second in this conversation.
    fireEvent.click(
      await screen.findByRole(
        "button",
        { name: "Always allow" },
        { timeout: 15_000 },
      ),
    );
    expect(
      await screen.findByText(
        "All six scenario and metric tools returned.",
        {},
        { timeout: 15_000 },
      ),
    ).not.toBeNull();
    const history = await fixture.client?.history();
    if (!history)
      throw new Error("The real Brunch conversation was not created");
    const expectedCalls = [
      ["scenario-call", "addScenario"],
      ["metric-call", "addMetric"],
      ["update-scenario-call", "updateScenario"],
      ["update-metric-call", "updateMetric"],
      ["remove-scenario-call", "removeScenario"],
      ["remove-metric-call", "removeMetric"],
    ] as const;
    const deliveries = clientToolHistoryFrom(history.messages).results.filter(
      ({ toolCallId }) => expectedCalls.some(([id]) => id === toolCallId),
    );
    expect(deliveries).toHaveLength(6);
    expect(deliveries).toMatchObject(
      expectedCalls.map(([toolCallId, toolName]) => ({
        toolCallId,
        toolName,
        output: { applied: true },
      })),
    );
    await waitFor(() => expect(changes).toHaveLength(6));
    expect(deliveries.map(({ metadata }) => metadata)).toMatchObject(
      changes.map((change, index) => ({
        documentRevision: {
          before: index === 0 ? initialRevision : changes[index - 1]?.revision,
          after: change.revision,
        },
      })),
    );
    expect(
      deliveries.every(
        ({ metadata }) =>
          typeof metadata === "object" &&
          metadata !== null &&
          "readBack" in metadata,
      ),
    ).toBe(true);
    const outline = clientToolHistoryFrom(history.messages).results.find(
      ({ toolCallId }) => toolCallId === "outline-call",
    );
    expect(outline?.metadata).toEqual({
      documentRevision: { before: initialRevision },
    });
    expect(JSON.stringify(outline?.output)).not.toMatch(/"x":|"y":/u);
    // The model invents legacy ids; the stored document holds them converted.
    const originalScenario = {
      id: toPetrinautId(scenario.id),
      name: scenario.name,
    };
    const originalMetric = { id: toPetrinautId(metric.id), name: metric.name };
    const updatedScenario = { ...originalScenario, name: "UpdatedBaseline" };
    const updatedMetric = { ...originalMetric, name: "UpdatedThroughput" };
    expect(
      changes.map(({ scenarios, metrics }) => ({ scenarios, metrics })),
    ).toEqual([
      { scenarios: [originalScenario], metrics: [] },
      { scenarios: [originalScenario], metrics: [originalMetric] },
      { scenarios: [updatedScenario], metrics: [originalMetric] },
      { scenarios: [updatedScenario], metrics: [updatedMetric] },
      { scenarios: [], metrics: [updatedMetric] },
      { scenarios: [], metrics: [] },
    ]);
    expect(new Set(changes.map(({ revision }) => revision)).size).toBe(6);
    const lastRevision = changes.at(-1)?.revision;
    if (!lastRevision) throw new Error("The final change had no revision");
    // The open net is kept in its Automerge document, not in local storage.
    const [netDocument] = Object.values((await tabRepo()).handles);
    if (!netDocument) throw new Error("The net has no Automerge document");
    await waitFor(() => {
      const stored = JSON.parse(JSON.stringify(netDocument.doc())) as SDCPN;
      expect(documentRevisionOf(stored)).toBe(lastRevision);
      expect(stored.scenarios ?? []).toEqual([]);
      expect(stored.metrics ?? []).toEqual([]);
    });
    unsubscribe();
  } finally {
    unmount();
    fixture.fetch = null;
    fixture.client = null;
    await server.stop();
  }
}, 30_000);
