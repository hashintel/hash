/** @vitest-environment jsdom */
import {
  act,
  cleanup,
  fireEvent,
  render,
  within,
} from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import { brunchTools } from "@hashintel/brunch-agent";
import {
  canonicalizePetrinautIds,
  createJsonDocHandle,
  getLatestNetDefinitionToolName,
} from "@hashintel/petrinaut-core";
import { ErrorTrackerContext } from "@hashintel/petrinaut/react";
import { Petrinaut } from "@hashintel/petrinaut/ui";

import {
  findComposerField,
  replaceComposerText,
} from "../../../../testing/composer-field";
import {
  InProcessLspWorker,
  NoopResizeObserver,
  preloadLanguageServer,
} from "../../../../testing/petrinaut-jsdom";
import {
  brunchEvaluationConversationIdFrom,
  ordinaryConstructionConversationIdFrom,
} from "../../../hosts/petrinaut/document-conversation";
import { documentRevisionOf } from "../../../hosts/petrinaut/document-revision";
import {
  BrunchProvider,
  type BrunchProviderSession,
} from "../../panel/brunch-provider";
import { brunchPlugin } from "../../panel/editor-api-plugin";
import { createBrowserCallFetch } from "../../testing/fake-flue-server";

import type { FlueConversationState } from "@flue/sdk";
import type { DraftPetrinautExperimentInput } from "@hashintel/brunch-agent";
import type { PetrinautDocHandle, SDCPN } from "@hashintel/petrinaut-core";

const server = await vi.hoisted(async () => {
  const { installPetrinautDomShims } =
    await import("../../../../testing/petrinaut-jsdom");
  installPetrinautDomShims();
  const { createFakeFlueServer } =
    await import("../../testing/fake-flue-server");
  return createFakeFlueServer();
});
vi.mock("@flue/sdk", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@flue/sdk")>()),
  createFlueClient: (options: { url: string; fetch?: typeof fetch }) =>
    server.createFlueClient(options),
}));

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

const scope = { actorKey: "test-owner", chatEndpoint: "/agents/petrinaut" };
const documentId = "net-1";
const conversationId = brunchEvaluationConversationIdFrom(
  ordinaryConstructionConversationIdFrom(documentId),
);

/** A net the draft below prepares against: its scenario and metric exist. */
const makeDefinition = (): SDCPN =>
  canonicalizePetrinautIds({
    places: [],
    transitions: [],
    types: [],
    parameters: [],
    differentialEquations: [],
    scenarios: [
      {
        id: "scenario__peak_demand",
        name: "PeakDemand",
        title: "Peak demand",
        scenarioParameters: [
          {
            id: "scenario-parameter-agents",
            name: "agents",
            type: "integer",
            default: 4,
          },
        ],
        parameterOverrides: {},
        initialState: { type: "per_place", content: {} },
      },
    ],
    metrics: [
      {
        id: "metric__average_waiting_time",
        name: "AverageWaitingTime",
        title: "Average waiting time",
        expression: "1",
      },
    ],
  });

const draftInput: DraftPetrinautExperimentInput = {
  experiment: {
    name: "Staffing under peak demand",
    scenarioId: "scenario__peak_demand",
    scenarioParameterValues: { agents: { mode: "range", min: 2, max: 8 } },
    runCount: 20,
    seed: 7,
    dt: 1,
    maxTime: 120,
    metricIds: ["metric__average_waiting_time"],
    execution: {
      mode: "optimize",
      objectiveMetricId: "metric__average_waiting_time",
      direction: "minimize",
      steps: 3,
      runsPerStep: 5,
    },
  },
  declarations: [
    {
      subject: "maxTime",
      statement: "Minutes; the two-hour peak window is 120 minutes.",
    },
  ],
  unsupported: [],
};

const draftCallId = "draft-1";

/**
 * The server's side of the claim: the draft call is issued to whichever page
 * claims it on this binding. Both pages reach the same answer, so only which
 * page asks tells who claimed it.
 */
const issued = (toolCallId: string, binding: string | null) =>
  toolCallId === draftCallId && binding !== null
    ? {
        capability: "capability-draft-1",
        binding,
        toolName: brunchTools.draftPetrinautExperiment,
        input: draftInput,
      }
    : undefined;

/**
 * One page: the real provider, plugin, editor and panel on its own document
 * handle and browser `fetch`. Two pages of the same actor and document reach
 * the same conversation on the in-memory Flue server.
 */
const renderPage = (initial: SDCPN) => {
  const browser = createBrowserCallFetch(issued);
  const handle = createJsonDocHandle({ initial });
  const session: BrunchProviderSession = {
    ...scope,
    fetch: browser.fetch,
    openDocument: { documentId, editor: { handle, readTitle: () => "Net" } },
    conversationPointer: {
      conversationId: null,
      start: () => {},
      replace: () => {},
    },
    voice: { enabled: false, realtime: false },
    interviewBudget: { enabled: false, level: "off", setLevel: () => {} },
    words: { enabled: false },
  };
  const { container } = render(
    <ErrorTrackerContext value={{ captureException: () => {} }}>
      <BrunchProvider session={session}>
        <Petrinaut handle={handle} plugins={[brunchPlugin]} />
      </BrunchProvider>
    </ErrorTrackerContext>,
  );
  return { browser, handle, container };
};

type Page = ReturnType<typeof renderPage>;

const openBrunch = async (page: Page) => {
  fireEvent.click(
    await within(page.container).findByRole("button", {
      name: "Show AI assistant",
    }),
  );
  return findComposerField(page.container);
};

/** Lets the panel's message throttle, the claim's polls and effects run. */
const settle = () =>
  act(() => new Promise((resolve) => setTimeout(resolve, 300)));

const addPlace = (handle: PetrinautDocHandle) =>
  act(async () => {
    handle.change((draft) => {
      draft.places.push({
        id: "hand-place",
        name: "Hand place",
        colorId: null,
        dynamicsEnabled: false,
        x: 0,
        y: 0,
      });
    });
  });

/**
 * The record once `submissionId`'s turn has read the net (at `readRevision`,
 * unless `read` is false) and then drafted the experiment, its draft call
 * issued to the browser and still open.
 */
const draftIssued = ({
  submissionId,
  readRevision,
  read = true,
}: {
  submissionId: string;
  readRevision: string;
  read?: boolean;
}): FlueConversationState =>
  ({
    conversationId,
    messages: [
      {
        id: "user-1",
        role: "user",
        purpose: "user",
        display: "visible",
        submissionId,
        parts: [{ type: "text", text: "Draft the staffing experiment." }],
      },
      {
        id: "assistant-1",
        role: "assistant",
        purpose: "assistant",
        display: "visible",
        submissionId,
        parts: [
          ...(read
            ? [
                {
                  type: "dynamic-tool",
                  toolName: getLatestNetDefinitionToolName,
                  toolCallId: "read-1",
                  state: "output-available",
                  input: {},
                  output: {
                    brunchBrowserResult: true,
                    output: { places: [], transitions: [] },
                    metadata: { documentRevision: { before: readRevision } },
                  },
                },
              ]
            : []),
          {
            type: "dynamic-tool",
            toolName: brunchTools.draftPetrinautExperiment,
            toolCallId: draftCallId,
            state: "input-available",
            input: draftInput,
          },
        ],
      },
    ],
    settlements: [],
  }) as FlueConversationState;

const claimsOf = (page: Page) =>
  page.browser.requests.filter(
    (request) =>
      request.startsWith("GET ") &&
      request.endsWith(`/browser-calls/${draftCallId}`),
  );
const resultsOf = (page: Page) =>
  page.browser.bodies.filter(({ path }) =>
    path.endsWith(`/browser-calls/${draftCallId}`),
  );

const renderedCall = (page: Page) =>
  page.container.querySelector(`[data-tool-call-id="${draftCallId}"]`);

/**
 * Two pages of the same conversation, each on its own editor of the same
 * net; page A sends the turn whose reply drafts the experiment.
 */
const sendFromA = async () => {
  const pageA = renderPage(makeDefinition());
  const pageB = renderPage(makeDefinition());
  const composerA = await openBrunch(pageA);
  await openBrunch(pageB);
  await vi.waitFor(() => expect(server.clients).toHaveLength(2));
  const [clientA, clientB] = server.clients;
  expect(clientB?.url).toBe(clientA?.url);
  await replaceComposerText(composerA, "Draft the staffing experiment.");
  fireEvent.click(
    within(pageA.container).getByRole("button", { name: "Send message" }),
  );
  await vi.waitFor(() => expect(server.sends).toHaveLength(1));
  return { pageA, pageB, url: clientA!.url };
};

test("the page whose send drafted the call claims and prepares it on its own editor; the observing page renders it pending elsewhere and never claims it", async () => {
  const { pageA, pageB, url } = await sendFromA();
  const readRevision = documentRevisionOf(pageA.handle.doc()!);
  await act(async () => {
    server.publish(
      url,
      draftIssued({ submissionId: "submission-1", readRevision }),
    );
    // Page B opened on the absent conversation without sending, so it refreshes to observe.
    server.refresh(url);
  });

  // Both pages render the same call from the same record.
  await vi.waitFor(() => {
    expect(renderedCall(pageA)).not.toBeNull();
    expect(renderedCall(pageB)).not.toBeNull();
  });

  // Page A claims it on the conversation's binding and settles it as drafted.
  await vi.waitFor(() => expect(resultsOf(pageA)).toHaveLength(1));
  expect(claimsOf(pageA)).toHaveLength(1);
  const [result] = resultsOf(pageA);
  expect(result?.body).toMatchObject({
    capability: "capability-draft-1",
    toolName: brunchTools.draftPetrinautExperiment,
    output: { status: "drafted" },
  });
  const body = result?.body as { binding?: string } | undefined;
  expect(JSON.parse(body?.binding ?? "null")).toMatchObject({
    conversationId,
  });

  // Page B observes the same call: it shows it pending in another editor,
  // and asks the server nothing about it.
  await settle();
  expect(renderedCall(pageB)?.textContent).toContain(
    "being prepared in another editor",
  );
  expect(renderedCall(pageA)?.textContent).not.toContain("another editor");
  expect(claimsOf(pageB)).toHaveLength(0);
  expect(resultsOf(pageB)).toHaveLength(0);
});

test("the claiming page rechecks its own editor: a model changed since the recorded read settles the draft as invalid", async () => {
  const { pageA, pageB, url } = await sendFromA();
  const readRevision = documentRevisionOf(pageA.handle.doc()!);
  // Page A's editor changes after the turn's read was recorded.
  await addPlace(pageA.handle);
  await act(async () => {
    server.publish(
      url,
      draftIssued({ submissionId: "submission-1", readRevision }),
    );
  });

  await vi.waitFor(() => expect(resultsOf(pageA)).toHaveLength(1));
  expect(claimsOf(pageA)).toHaveLength(1);
  const [result] = resultsOf(pageA);
  expect(result?.body).toMatchObject({ output: { status: "invalid" } });
  expect(JSON.stringify(result?.body)).toContain("model changed");
  await settle();
  expect(claimsOf(pageB)).toHaveLength(0);
});

test("the claiming page drafts only after a recorded net read in the call's own history prefix", async () => {
  const { pageA, pageB, url } = await sendFromA();
  const readRevision = documentRevisionOf(pageA.handle.doc()!);
  await act(async () => {
    server.publish(
      url,
      draftIssued({ submissionId: "submission-1", readRevision, read: false }),
    );
  });

  await vi.waitFor(() => expect(resultsOf(pageA)).toHaveLength(1));
  const [result] = resultsOf(pageA);
  expect(result?.body).toMatchObject({ output: { status: "invalid" } });
  expect(JSON.stringify(result?.body)).toContain("read the latest model");
  await settle();
  expect(claimsOf(pageB)).toHaveLength(0);
});
