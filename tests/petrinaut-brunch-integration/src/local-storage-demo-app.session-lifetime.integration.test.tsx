// @vitest-environment jsdom
import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import { setProvider } from "@flue/runtime";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useEffect, useState } from "react";
import { afterAll, afterEach, beforeAll, expect, test, vi } from "vitest";

import { loadBuiltBrunchApplication } from "@apps/brunch-agent/testing/load-built-application";
import { assistantSelectionStorageKey } from "@apps/petrinaut-website/src/main/app/local-storage-demo/assistant-selection";
import { LocalStorageDemoApp } from "@apps/petrinaut-website/src/main/app/local-storage-demo/local-storage-demo-app";
import { clientToolHistoryFrom } from "@hashintel/brunch-agent";
import {
  composerText,
  findComposerField,
  replaceComposerText,
} from "@hashintel/brunch-agent/testing/composer-field";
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

/**
 * The page's sessions, one per actual editor of the chosen conversation:
 * each opens its own browser Flue client and observes through it.
 */
const fixture = vi.hoisted(() => ({
  fetch: null as typeof fetch | null,
  /** The latest browser client. */
  client: null as FlueClient | null,
  handle: null as PetrinautDocHandle | null,
  /** Every Flue client the browser made, with what it asked of the server. */
  browserClients: [] as { wait: number; observe: number }[],
  /** Every Flue client the browser made, in order. */
  clients: [] as FlueClient[],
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
      if (options.fetch !== undefined) return client;
      fixture.client = client;
      fixture.clients.push(client);
      const calls = { wait: 0, observe: 0 };
      fixture.browserClients.push(calls);
      const wait = client.wait.bind(client);
      client.wait = (...args) => {
        calls.wait += 1;
        return wait(...args);
      };
      const observe = client.observe.bind(client);
      client.observe = (...args) => {
        calls.observe += 1;
        return observe(...args);
      };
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

const originalFetch = globalThis.fetch;
beforeAll(async () => {
  await preloadMonaco();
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
  fixture.handle = null;
  fixture.client = null;
  fixture.browserClients = [];
  fixture.clients = [];
  localStorage.clear();
});
afterAll(() => {
  globalThis.fetch = originalFetch;
});

const scenarioNamed = (id: string, name: string) => ({
  id: toPetrinautId(id),
  name,
  scenarioParameters: [],
  parameterOverrides: {},
  initialState: { type: "per_place" as const, content: {} },
});
const firstNetId = toPetrinautId("net-1");
const secondNetId = toPetrinautId("net-2");
const emptyDefinition: SDCPN = {
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
};

type Responses = Parameters<ReturnType<typeof fauxProvider>["setResponses"]>[0];

/**
 * Starts the built Brunch in process. `gate` sees each browser request first
 * and may hold it: it returns a promise the request waits for.
 */
const startServer = async (
  responses: Responses,
  gate: (request: Request) => Promise<void> | undefined = () => undefined,
) => {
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
  faux.setResponses(responses);
  const server = await loadBuiltBrunchApplication();
  setProvider(faux.provider);
  fixture.fetch = async (input, init) => {
    const request = input instanceof Request ? input : new Request(input, init);
    await gate(request);
    return server.fetch(request);
  };
  return { server, faux };
};

/** The website on `firstNetId`, with a way to open another net as its menu does. */
const renderWebsite = (nets: Readonly<Record<string, SDCPN>>) => {
  localStorage.setItem(assistantSelectionStorageKey, "brunch");
  localStorage.setItem(
    "petrinaut:plugin:website.walkthrough",
    JSON.stringify({ showOnInit: false }),
  );
  localStorage.setItem(
    "petrinaut-sdcpn",
    JSON.stringify(
      Object.fromEntries(
        Object.entries(nets).map(([id, sdcpn], index) => [
          id,
          {
            id,
            revisionId: `initial-revision-${index}`,
            title: `Net ${index + 1}`,
            sdcpn,
            lastUpdated: new Date(index).toISOString(),
          },
        ]),
      ),
    ),
  );
  const openNet = { current: (_netId: string) => {} };
  const Shell = () => {
    const [netId, setNetId] = useState<string>(firstNetId);
    useEffect(() => {
      openNet.current = setNetId;
    }, []);
    return (
      <LocalStorageDemoApp
        netId={netId}
        onOpenNet={setNetId}
        search={{}}
        onSearchChange={() => {}}
      />
    );
  };
  const view = render(<Shell />);
  return {
    ...view,
    /** Opens `netId` and waits for its editor, on a handle of its own. */
    open: async (netId: string) => {
      const previous = fixture.handle;
      await act(async () => openNet.current(netId));
      await waitFor(() => {
        expect(fixture.handle).not.toBe(previous);
        expect(fixture.handle?.id).toBe(netId);
      });
      return fixture.handle;
    },
  };
};

const showPanel = async () => {
  fireEvent.click(
    await screen.findByRole("button", { name: "Show AI assistant" }),
  );
};

const send = async (text: string) => {
  await replaceComposerText(await findComposerField(), text);
  fireEvent.click(screen.getByRole("button", { name: "Send message" }));
};

/** The turn has settled: the host's end-of-turn check included. */
const waitForSettledTurn = () =>
  waitFor(
    () => {
      expect(screen.getAllByText(/Nothing to record/u).length).toBeGreaterThan(
        0,
      );
      expect(
        screen.queryByRole("button", { name: "Stop AI response" }),
      ).toBeNull();
    },
    { timeout: 15_000 },
  );

test("standing consent ends with its editor: a new editor of the same conversation asks afresh", async () => {
  const firstReply = "Removed the first scenario and the second.";
  const secondReply = "Removed the third scenario.";
  const nothingToRecord = "Nothing to record about the removals.";
  const { server } = await startServer([
    // A change starts only from a view of the net in the model's context.
    fauxAssistantMessage(
      [fauxToolCall("readNetOutline", {}, { id: "outline-call" })],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage(
      [
        fauxToolCall(
          "removeScenario",
          { scenarioId: "first" },
          { id: "remove-first-call" },
        ),
      ],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage(
      [
        fauxToolCall(
          "removeScenario",
          { scenarioId: "second" },
          { id: "remove-second-call" },
        ),
      ],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage([fauxText(firstReply)]),
    // The host's end-of-turn check on the unexplained removals.
    fauxAssistantMessage([fauxText(nothingToRecord)]),
    fauxAssistantMessage(
      [fauxToolCall("readNetOutline", {}, { id: "second-outline-call" })],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage(
      [
        fauxToolCall(
          "removeScenario",
          { scenarioId: "third" },
          { id: "remove-third-call" },
        ),
      ],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage([fauxText(secondReply)]),
    fauxAssistantMessage([fauxText(nothingToRecord)]),
  ]);
  let unmount = () => {};
  try {
    const website = renderWebsite({
      [firstNetId]: {
        ...emptyDefinition,
        scenarios: [
          scenarioNamed("first", "First"),
          scenarioNamed("second", "Second"),
          scenarioNamed("third", "Third"),
        ],
      },
      [secondNetId]: emptyDefinition,
    });
    ({ unmount } = website);
    await showPanel();
    const firstHandle = fixture.handle;
    await send("Remove the first two scenarios.");
    // The first removal asks; Always allow covers the second on this editor.
    fireEvent.click(
      await screen.findByRole(
        "button",
        { name: "Always allow" },
        { timeout: 15_000 },
      ),
    );
    expect(
      await screen.findByText(firstReply, {}, { timeout: 15_000 }),
    ).not.toBeNull();
    expect(firstHandle?.doc()?.scenarios?.map(({ name }) => name)).toEqual([
      "Third",
    ]);
    await waitForSettledTurn();
    // Sending, and the conversation's first record arriving, kept the one
    // session: one client, one observation, no wait.
    expect(fixture.browserClients).toEqual([{ wait: 0, observe: 1 }]);

    // Another net, then this one again: a new editor, on a handle of its own,
    // of the same conversation.
    await website.open(secondNetId);
    const replacement = await website.open(firstNetId);
    expect(replacement).not.toBe(firstHandle);
    await showPanel();
    expect(
      await screen.findByText(firstReply, {}, { timeout: 15_000 }),
    ).not.toBeNull();
    await send("Remove the third scenario.");
    // The standing consent ended with the editor it was given on.
    const card = await screen.findByRole(
      "button",
      { name: "Always allow" },
      { timeout: 15_000 },
    );
    expect(replacement?.doc()?.scenarios?.map(({ name }) => name)).toEqual([
      "Third",
    ]);
    expect(card).not.toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Allow" }));
    expect(
      await screen.findByText(secondReply, {}, { timeout: 15_000 }),
    ).not.toBeNull();
    expect(replacement?.doc()?.scenarios ?? []).toEqual([]);
    await waitForSettledTurn();
    // One session per editor: the first net's, the second's, and the first's
    // again, each observing once and never waiting.
    expect(fixture.browserClients).toEqual([
      { wait: 0, observe: 1 },
      { wait: 0, observe: 1 },
      { wait: 0, observe: 1 },
    ]);
    const history = await fixture.client?.history();
    expect(history?.settlements.map(({ outcome }) => outcome)).toEqual([
      "completed",
      "completed",
    ]);
    expect(
      clientToolHistoryFrom(history?.messages ?? [])
        .results.filter(({ toolName }) => toolName === "removeScenario")
        .map(({ toolCallId, output }) => ({ toolCallId, output })),
    ).toMatchObject([
      { toolCallId: "remove-first-call", output: { applied: true } },
      { toolCallId: "remove-second-call", output: { applied: true } },
      { toolCallId: "remove-third-call", output: { applied: true } },
    ]);
  } finally {
    unmount();
    fixture.fetch = null;
    await server.stop();
  }
}, 60_000);

/** A place, so a net is not the empty net Brunch offers to start. */
const queuePlace = {
  id: toPetrinautId("queue"),
  name: "Queue",
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
};

/** A promise and the call that settles it. */
const held = () => {
  let release = () => {};
  const promise = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { promise, release };
};

const isSend = (request: Request) =>
  request.method === "POST" &&
  /^\/agents\/petrinaut\/[^/]+$/u.test(new URL(request.url).pathname);

test("a send admitted after its editor was left publishes nothing on the next document, and leaving stops its work", async () => {
  const question = "Remove the first scenario.";
  const admission = held();
  let sendsSeen = 0;
  const { server, faux } = await startServer(
    [
      fauxAssistantMessage(
        [fauxToolCall("readNetOutline", {}, { id: "outline-call" })],
        { stopReason: "toolUse" },
      ),
    ],
    (request) => {
      if (!isSend(request)) return undefined;
      sendsSeen += 1;
      return sendsSeen === 1 ? admission.promise : undefined;
    },
  );
  let unmount = () => {};
  try {
    const first = {
      ...emptyDefinition,
      places: [queuePlace],
      scenarios: [scenarioNamed("first", "First")],
    };
    const website = renderWebsite({
      [firstNetId]: first,
      [secondNetId]: { ...emptyDefinition, places: [queuePlace] },
    });
    ({ unmount } = website);
    await showPanel();
    await send(question);
    await waitFor(() => expect(sendsSeen).toBe(1));

    // The person opens another net while the send is still being admitted.
    const secondHandle = await website.open(secondNetId);
    let secondChanges = 0;
    const unsubscribe = secondHandle?.subscribe(() => {
      secondChanges += 1;
    });
    await showPanel();
    const secondComposer = await findComposerField();
    await act(async () => admission.release());

    // Flue admitted the first net's send, and the page's leaving stopped it.
    const firstClient = fixture.clients[0];
    await waitFor(
      async () => {
        const history = await firstClient?.history();
        expect(history?.settlements.map(({ outcome }) => outcome)).toEqual([
          "aborted",
        ]);
      },
      { timeout: 15_000 },
    );
    expect(faux.state.callCount).toBeLessThanOrEqual(1);
    // Nothing of it reached the second net: no message, no consent, no draft
    // and no change.
    expect(screen.queryByText(question)).toBeNull();
    expect(screen.queryByRole("button", { name: "Allow" })).toBeNull();
    expect(composerText(secondComposer)).toBe("");
    expect(secondChanges).toBe(0);
    expect(sendsSeen).toBe(1);
    // The second net's session is its own, observing once, and the first
    // net's stored document is as it was.
    expect(fixture.browserClients).toEqual([
      { wait: 0, observe: 1 },
      { wait: 0, observe: 1 },
    ]);
    const stored = JSON.parse(
      localStorage.getItem("petrinaut-sdcpn") ?? "{}",
    ) as Record<string, { sdcpn: SDCPN }>;
    expect(stored[firstNetId]?.sdcpn.scenarios).toEqual(first.scenarios);
    unsubscribe?.();
  } finally {
    unmount();
    fixture.fetch = null;
    await server.stop();
  }
}, 60_000);
