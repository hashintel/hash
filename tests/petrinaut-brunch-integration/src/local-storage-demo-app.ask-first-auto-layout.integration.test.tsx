// @vitest-environment jsdom
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import { setProvider } from "@flue/runtime";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

import { loadBuiltBrunchApplication } from "@apps/brunch-agent/testing/load-built-application";
import { assistantSelectionStorageKey } from "@apps/petrinaut-website/src/main/app/local-storage-demo/assistant-selection";
import { forgetTabRepo } from "@apps/petrinaut-website/src/main/app/local-storage-demo/documents/automerge/testing/memory-tab-repo";
import { LocalStorageDemoApp } from "@apps/petrinaut-website/src/main/app/local-storage-demo/local-storage-demo-app";
import { clientToolHistoryFrom } from "@hashintel/brunch-agent";
import {
  InProcessLspWorker,
  NoopResizeObserver,
  preloadMonaco,
} from "@hashintel/brunch-agent/testing/petrinaut-jsdom";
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
  // The panel reaches Brunch through its Flue client and its browser-call
  // requests alike; all of them go to the built app in process.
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

/** A net the person already arranged: every node stacked on one spot. */
const arrangedDefinition: SDCPN = {
  places: [
    {
      id: toPetrinautId("queue"),
      name: "Queue",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
    {
      id: toPetrinautId("served"),
      name: "Served",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
  ],
  transitions: [
    {
      id: toPetrinautId("serve"),
      name: "Serve",
      inputArcs: [
        { placeId: toPetrinautId("queue"), weight: 1, type: "standard" },
      ],
      outputArcs: [{ placeId: toPetrinautId("served"), weight: 1 }],
      lambdaType: "predicate",
      lambdaCode: "export default Lambda(() => true);",
      transitionKernelCode: "",
      x: 0,
      y: 0,
    },
  ],
  types: [],
  differentialEquations: [],
  parameters: [],
};

/** A net with nothing on it yet, for the agent to build. */
const emptyDefinition: SDCPN = {
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
};

const positionsOf = (definition: SDCPN) =>
  [...definition.places, ...definition.transitions].map(({ id, x, y }) => ({
    id,
    x,
    y,
  }));

const layoutCallId = "layout-call";
const retryLayoutCallId = "retry-layout-call";
const declinedOutput = {
  applied: false,
  reason: "The user declined the auto layout; nothing changed.",
};

/** A place the agent adds before it lays the net out. */
const addedPlace = {
  id: toPetrinautId("waiting"),
  name: "Waiting",
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
};
/** A second place, stacked on the first, when the agent builds a net. */
const secondAddedPlace = {
  ...addedPlace,
  id: toPetrinautId("done"),
  name: "Done",
};

const runAskFirstLayout = async ({
  decision,
  askUserFirst = true,
  seed = arrangedDefinition,
  agentAdds = [],
  retryDecision,
}: {
  /** The person's answer on the card; omitted when no card should appear. */
  readonly decision?: "Allow" | "Deny";
  readonly askUserFirst?: boolean;
  /** The net the page opens with. */
  readonly seed?: SDCPN;
  /** The places the agent adds, one call each, before it calls for the layout. */
  readonly agentAdds?: readonly (typeof addedPlace)[];
  /**
   * The person's answer on a second card, when the agent calls for the layout
   * again without asking after the first; omitted for no second call.
   */
  readonly retryDecision?: "Allow" | "Deny";
}) => {
  process.env.BRUNCH_CHAT_MODEL = "openai/faux-model";
  process.env.BRUNCH_CHAT_THINKING = "medium";
  process.env.BRUNCH_DEV_DB_PATH = ":memory:";
  process.env.OTEL_SDK_DISABLED = "true";
  const faux = fauxProvider({
    provider: "openai",
    models: [{ id: "faux-model", reasoning: true }],
  });
  let contextAfterLayout = "";
  const agentChangesNetFirst = agentAdds.length > 0;
  faux.setResponses([
    fauxAssistantMessage(
      [fauxToolCall("readNetOutline", {}, { id: "outline-call" })],
      { stopReason: "toolUse" },
    ),
    ...agentAdds.map((added) =>
      fauxAssistantMessage(
        [fauxToolCall("addPlace", added, { id: `add-${added.name}-call` })],
        { stopReason: "toolUse" },
      ),
    ),
    fauxAssistantMessage(
      [fauxToolCall("applyAutoLayout", { askUserFirst }, { id: layoutCallId })],
      { stopReason: "toolUse" },
    ),
    ...(retryDecision
      ? [
          fauxAssistantMessage(
            [
              fauxToolCall(
                "applyAutoLayout",
                { askUserFirst: false },
                { id: retryLayoutCallId },
              ),
            ],
            { stopReason: "toolUse" },
          ),
        ]
      : []),
    (context) => {
      contextAfterLayout = JSON.stringify(context.messages);
      return fauxAssistantMessage([fauxText("The layout call returned.")]);
    },
  ]);
  const server = await loadBuiltBrunchApplication();
  setProvider(faux.provider);
  const requestedPaths: string[] = [];
  fixture.fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    requestedPaths.push(new URL(request.url).pathname);
    return server.fetch(request);
  };
  const documentId = toPetrinautId("net-1");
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
          revisionId: "initial-revision",
          title: "Queue",
          sdcpn: seed,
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
    const initialPositions = positionsOf(openedDefinition);
    let positionsAtCard: ReturnType<typeof positionsOf> | undefined;
    const seededIds = new Set(initialPositions.map(({ id }) => id));
    const seededPositionsOf = (definition: SDCPN | undefined) =>
      positionsOf(definition ?? openedDefinition).filter(({ id }) =>
        seededIds.has(id),
      );
    let changeCount = 0;
    const unsubscribe = handle.subscribe(() => {
      changeCount += 1;
    });
    fireEvent.click(showPanel);
    const composer = await screen.findByRole<HTMLTextAreaElement>("textbox", {
      name: "Message AI assistant",
    });
    fireEvent.change(composer, { target: { value: "Tidy up this net." } });
    fireEvent.click(screen.getByRole("button", { name: "Send message" }));

    if (decision) {
      const card = await screen.findByRole(
        "region",
        { name: "Approve auto layout" },
        { timeout: 15_000 },
      );
      expect(card.textContent).toContain("Run auto layout?");
      expect(screen.getByRole("button", { name: "Allow" })).not.toBeNull();
      expect(screen.getByRole("button", { name: "Deny" })).not.toBeNull();
      expect(screen.queryByRole("button", { name: "Always allow" })).toBeNull();
      // Nothing moves while the person decides.
      if (!agentChangesNetFirst) expect(changeCount).toBe(0);
      expect(seededPositionsOf(handle.doc())).toEqual(initialPositions);
      positionsAtCard = positionsOf(handle.doc() ?? openedDefinition);
      fireEvent.click(screen.getByRole("button", { name: decision }));
    }

    let retryCardShown = false;
    if (retryDecision) {
      expect(
        screen.queryByRole("region", { name: "Approve auto layout" }),
      ).toBeNull();
      await screen.findByRole(
        "region",
        { name: "Approve auto layout" },
        { timeout: 15_000 },
      );
      retryCardShown = true;
      expect(seededPositionsOf(handle.doc())).toEqual(initialPositions);
      fireEvent.click(screen.getByRole("button", { name: retryDecision }));
    }

    expect(
      await screen.findByText(
        "The layout call returned.",
        {},
        { timeout: 15_000 },
      ),
    ).not.toBeNull();
    const approvalCardShown =
      screen.queryByRole("region", { name: "Approve auto layout" }) !== null;
    const history = await fixture.client?.history();
    if (!history)
      throw new Error("The real Brunch conversation was not created");
    const layoutParts = history.messages
      .flatMap(({ parts }) => parts)
      .filter(
        (part) =>
          part.type === "dynamic-tool" && part.toolCallId === layoutCallId,
      );
    const { results } = clientToolHistoryFrom(history.messages);
    const layoutResults = results.filter(
      ({ toolCallId }) => toolCallId === layoutCallId,
    );
    const retryLayoutResults = results.filter(
      ({ toolCallId }) => toolCallId === retryLayoutCallId,
    );
    const finalDefinition = handle.doc();
    if (!finalDefinition) throw new Error("The real editor lost its document");
    unsubscribe();
    return {
      approvalCardShown,
      retryCardShown,
      layoutParts,
      layoutResults,
      retryLayoutResults,
      initialPositions,
      positionsAtCard,
      finalPositions: positionsOf(finalDefinition),
      finalSeededPositions: seededPositionsOf(finalDefinition),
      finalPlaceIds: finalDefinition.places.map(({ id }) => id),
      changeCount,
      failurePaths: requestedPaths.filter((path) => path.endsWith("/fail")),
      layoutCallPaths: requestedPaths.filter((path) =>
        path.includes(`/${layoutCallId}`),
      ),
      contextAfterLayout,
    };
  } finally {
    unmount();
    fixture.fetch = null;
    fixture.client = null;
    await server.stop();
  }
};

test("an ask-first auto layout the person allows runs through Brunch's held call", async () => {
  const run = await runAskFirstLayout({ decision: "Allow" });
  // The page claimed the held call and settled it; nothing reported a failure.
  expect(run.layoutCallPaths.length).toBeGreaterThan(0);
  expect(run.failurePaths).toEqual([]);
  expect(run.layoutParts).toMatchObject([{ state: "output-available" }]);
  expect(run.layoutResults).toMatchObject([
    {
      toolCallId: layoutCallId,
      toolName: "applyAutoLayout",
      output: { applied: true },
    },
  ]);
  expect(run.changeCount).toBeGreaterThan(0);
  expect(run.finalPositions).not.toEqual(run.initialPositions);
}, 30_000);

test("an auto layout the agent doesn't ask about asks on the person's net the agent hasn't changed, and Deny tells it nothing changed", async () => {
  // The seeded net is the person's: the agent has made no change to it.
  const run = await runAskFirstLayout({
    decision: "Deny",
    askUserFirst: false,
  });
  expect(run.layoutCallPaths.length).toBeGreaterThan(0);
  expect(run.failurePaths).toEqual([]);
  expect(run.layoutParts).toMatchObject([{ state: "output-available" }]);
  expect(run.layoutResults).toMatchObject([
    { toolCallId: layoutCallId, toolName: "applyAutoLayout" },
  ]);
  expect(run.layoutResults[0]?.output).toEqual(declinedOutput);
  expect(run.changeCount).toBe(0);
  expect(run.finalPositions).toEqual(run.initialPositions);
  expect(run.contextAfterLayout).toContain(declinedOutput.reason);
}, 30_000);

test("an ask-first auto layout the person denies tells the agent nothing changed", async () => {
  const run = await runAskFirstLayout({ decision: "Deny" });
  expect(run.layoutCallPaths.length).toBeGreaterThan(0);
  expect(run.failurePaths).toEqual([]);
  expect(run.layoutParts).toMatchObject([{ state: "output-available" }]);
  expect(run.layoutResults).toMatchObject([
    { toolCallId: layoutCallId, toolName: "applyAutoLayout" },
  ]);
  expect(run.layoutResults[0]?.output).toEqual(declinedOutput);
  expect(run.changeCount).toBe(0);
  expect(run.finalPositions).toEqual(run.initialPositions);
  // The model's next step sees the decline.
  expect(run.contextAfterLayout).toContain(declinedOutput.reason);
}, 30_000);

test("an auto layout the agent doesn't ask about runs without asking on a net the agent built from empty", async () => {
  // The page opens on an empty net; the agent builds it, and the person
  // changes nothing after.
  const run = await runAskFirstLayout({
    askUserFirst: false,
    seed: emptyDefinition,
    agentAdds: [addedPlace, secondAddedPlace],
  });
  expect(run.approvalCardShown).toBe(false);
  expect(run.layoutCallPaths.length).toBeGreaterThan(0);
  expect(run.failurePaths).toEqual([]);
  expect(run.layoutParts).toMatchObject([{ state: "output-available" }]);
  expect(run.layoutResults).toMatchObject([
    {
      toolCallId: layoutCallId,
      toolName: "applyAutoLayout",
      output: { applied: true },
    },
  ]);
  expect(run.finalPlaceIds).toEqual([addedPlace.id, secondAddedPlace.id]);
  // The agent's two stacked places were spread out by the layout.
  expect(run.finalPositions).not.toEqual(
    [addedPlace, secondAddedPlace].map(({ id, x, y }) => ({ id, x, y })),
  );
}, 30_000);

test("an auto layout the agent doesn't ask about asks once the agent has added to the person's net, and Deny keeps their arrangement", async () => {
  const run = await runAskFirstLayout({
    decision: "Deny",
    askUserFirst: false,
    agentAdds: [addedPlace],
  });
  expect(run.layoutCallPaths.length).toBeGreaterThan(0);
  expect(run.failurePaths).toEqual([]);
  expect(run.layoutResults).toMatchObject([
    { toolCallId: layoutCallId, toolName: "applyAutoLayout" },
  ]);
  expect(run.layoutResults[0]?.output).toEqual(declinedOutput);
  expect(run.finalPlaceIds).toContain(addedPlace.id);
  expect(run.finalSeededPositions).toEqual(run.initialPositions);
  expect(run.contextAfterLayout).toContain(declinedOutput.reason);
}, 30_000);

test("after the person denies an auto layout on a net the agent built from empty, the agent's next one asks again, though the agent doesn't ask", async () => {
  // The agent builds the net from empty, asks before laying it out, and the
  // person denies; it then calls for the layout again without asking.
  const run = await runAskFirstLayout({
    seed: emptyDefinition,
    agentAdds: [addedPlace, secondAddedPlace],
    decision: "Deny",
    retryDecision: "Deny",
  });
  expect(run.retryCardShown).toBe(true);
  expect(run.failurePaths).toEqual([]);
  expect(run.layoutResults).toMatchObject([
    { toolCallId: layoutCallId, toolName: "applyAutoLayout" },
  ]);
  expect(run.layoutResults[0]?.output).toEqual(declinedOutput);
  expect(run.retryLayoutResults).toMatchObject([
    { toolCallId: retryLayoutCallId, toolName: "applyAutoLayout" },
  ]);
  expect(run.retryLayoutResults[0]?.output).toEqual(declinedOutput);
  // The agent's places are in, where it put them; nothing was laid out.
  expect(run.finalPlaceIds).toEqual([addedPlace.id, secondAddedPlace.id]);
  expect(run.positionsAtCard).toBeDefined();
  expect(run.finalPositions).toEqual(run.positionsAtCard);
  expect(run.contextAfterLayout).toContain(declinedOutput.reason);
}, 30_000);
