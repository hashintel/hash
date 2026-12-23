/** @vitest-environment jsdom */
/**
 * HASH's Petrinaut tools as the page runs them: an issued call is claimed,
 * admitted, started and settled through Brunch's in-band browser calls, runs
 * its canonical operations against the editor, and records the document's
 * revision as one call.
 */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { canonicalContent, hashProcessEditorId } from "@hashintel/brunch-agent";
import {
  createJsonDocHandle,
  createPetrinaut,
  createReadableStore,
  type PetrinautExperimentResult,
  petrinautExperimentRequestSchema,
  type SDCPN,
  toPetrinautId,
} from "@hashintel/petrinaut-core";

import { approvalOptionsFor } from "../../tools/approval-policy";
import {
  createInBandBrowserCalls,
  type InBandBrowserCallAdmission,
} from "../../tools/in-band-browser-call";
import {
  createBrunchMutationAdmission,
  createBrunchMutationApprovalCoordinator,
  createBrunchMutationApprovalWidget,
} from "../../ui/cards/brunch-mutation-approval";
import { createTestEditorApi } from "../../ui/testing/create-test-editor-api";
import {
  createCanonicalPetrinautHostTools,
  EMPTY_CANONICAL_PETRINAUT_REPLAY,
  issuedCanonicalCallsFromHistory,
} from "../petrinaut/brunch-petrinaut-tools";
import { documentRevisionOf } from "../petrinaut/document-revision";
import { summariseRun } from "../petrinaut/experiments/experiment-run-summary";
import { packRunWithin } from "../petrinaut/experiments/stored-experiment-run";
import { readUserGuidePage } from "../petrinaut/user-guide";
import { hashPetrinautHostTools } from "./hash-petrinaut-host-tools";

import type { HostToolResultMetadata } from "../../../contracts/hosts/petrinaut/browser-metadata";
import type { ExperimentRecord } from "../petrinaut/experiments/experiment-run-source";
import type { FlueClient } from "@flue/sdk";
import type {
  BrowserCallResultBody,
  ClientToolResultMetadata,
} from "@hashintel/brunch-agent";

// The real summary and packing, which a test can make throw.
vi.mock(
  import("../petrinaut/experiments/experiment-run-summary"),
  async (importOriginal) => {
    const actual = await importOriginal();
    return { ...actual, summariseRun: vi.fn(actual.summariseRun) };
  },
);
vi.mock(
  import("../petrinaut/experiments/stored-experiment-run"),
  async (importOriginal) => {
    const actual = await importOriginal();
    return { ...actual, packRunWithin: vi.fn(actual.packRunWithin) };
  },
);

vi.hoisted(() => {
  window.matchMedia = (media) => ({
    media,
    matches: false,
    onchange: null,
    addListener() {},
    removeListener() {},
    addEventListener() {},
    removeEventListener() {},
    dispatchEvent: () => true,
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const emptyNet: SDCPN = {
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
};
const placeNamed = (id: string, name: string) => ({
  id,
  name,
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
});
const place = { ...placeNamed("queue", "Queue"), targetComponentId: null };
/** Two places and a transition taking one token from the first. */
const servedNet: SDCPN = {
  ...emptyNet,
  places: [placeNamed("queue", "Queue"), placeNamed("buffer", "Buffer")],
  transitions: [
    {
      id: "serve",
      name: "Serve",
      inputArcs: [{ placeId: "queue", weight: 1, type: "standard" }],
      outputArcs: [],
      lambdaType: "predicate",
      lambdaCode: "",
      transitionKernelCode: "",
      x: 0,
      y: 0,
    },
  ],
};
const binding = { conversationId: "conversation", documentId: "document" };

/**
 * Runs one issued call as the page does, against a fresh editor holding
 * `initial`: claims it, admits it, starts it, runs the host tool, and settles
 * it. Returns what the browser posted as the call's result, or the failure it
 * reported, and the metadata fields the tool handed its result.
 */
const runIssuedCall = async (
  toolName: string,
  input: unknown,
  {
    initial = emptyNet,
    admit,
    editor = {},
  }: {
    initial?: SDCPN;
    admit?: InBandBrowserCallAdmission;
    /** The editor's title, title setter, refusal and experiment runner. */
    editor?: Parameters<typeof createTestEditorApi>[1];
  } = {},
) => {
  const instance = createPetrinaut({
    document: createJsonDocHandle({
      id: "document",
      initial: structuredClone(initial),
      capabilities: { disabledExtensions: [] },
    }),
  });
  const api = createTestEditorApi(instance, editor);
  const { edit } = api.document;
  const host = createCanonicalPetrinautHostTools({
    handle: instance.handle,
    readTitle: () => "Untitled",
    replayReadiness: {
      status: "ready",
      replay: EMPTY_CANONICAL_PETRINAUT_REPLAY,
    },
  });
  const posted: { url: string; body: unknown }[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (url, init) => {
      if (init?.method === "POST") {
        posted.push({
          url: url instanceof Request ? url.url : url.toString(),
          body: JSON.parse(
            typeof init.body === "string" ? init.body : "null",
          ) as unknown,
        });
        return new Response(null, { status: 204 });
      }
      return Response.json({
        capability: "capability",
        binding: canonicalContent(binding),
        toolName,
        input,
      });
    }),
  );
  const calls = createInBandBrowserCalls({
    client: Promise.resolve({
      url: "http://brunch.local/agents/hash/instance",
    } as FlueClient),
    actorKey: "owner",
    binding,
    metadataFor: host.clientToolResultMetadataFor,
    prepareInput: host.mapClientToolInput,
    admit: admit ?? (async () => ({ admitted: true })),
    acceptsRevision: host.acceptsRevision,
  });
  const tool = hashPetrinautHostTools.find(
    (candidate) => candidate.toolName === toolName,
  );
  if (!tool) throw new Error(`The page has no ${toolName}.`);
  const definitionBefore = instance.handle.doc();
  if (!definitionBefore) throw new Error("The test document is unavailable.");
  const before = documentRevisionOf(definitionBefore);
  let handed: HostToolResultMetadata | undefined;
  const settled = calls
    .run(
      {
        toolCallId: "call",
        toolName,
        input,
        signal: new AbortController().signal,
      },
      async (issued) => {
        const output = await tool.execute({
          input: tool.inputParser.parse(issued),
          edit,
          handle: instance.handle,
          readDiagnosticsContext: async () => "No diagnostics",
          document: api.document,
          experiments: api.experiments,
          toolCallId: "call",
          signal: new AbortController().signal,
          handResultMetadata: (fields) => {
            handed = fields;
          },
        });
        return handed === undefined ? { output } : { output, metadata: handed };
      },
    )
    .then(
      () => undefined,
      (error: unknown) => error,
    );
  const outcome = async () => {
    const failure = await settled;
    const result = posted.find(({ url }) => url.endsWith("/call"))?.body as
      | BrowserCallResultBody
      | undefined;
    const definition = instance.handle.doc();
    if (!definition) throw new Error("The test document is unavailable.");
    return {
      before,
      definitionBefore,
      definition,
      revision: documentRevisionOf(definition),
      result,
      failure,
      posted,
      handed,
    };
  };
  return { outcome };
};

test("a call for the page's editor adds the place and settles with the revisions before and after and the net read back", async () => {
  const { before, definition, revision, result } = await (
    await runIssuedCall("petrinaut_create_place", {
      editor_id: hashProcessEditorId,
      ...place,
    })
  ).outcome();
  expect(definition.places).toMatchObject([
    { id: toPetrinautId("queue"), name: "Queue" },
  ]);
  expect(result?.output).not.toMatchObject({ applied: false });
  expect(result?.metadata).toEqual({
    documentRevision: { before, after: revision },
    readBack: {
      ...emptyNet,
      places: [
        {
          id: toPetrinautId("queue"),
          name: "Queue",
          colorId: null,
          dynamicsEnabled: false,
        },
      ],
    },
  });
});

test("a call naming an editor the page doesn't show fails as started and leaves the net as it was", async () => {
  const { definition, failure, posted } = await (
    await runIssuedCall("petrinaut_create_place", {
      editor_id: "another-editor",
      ...place,
    })
  ).outcome();
  expect(failure).toBeInstanceOf(Error);
  expect(definition.places).toEqual([]);
  expect(posted).toEqual([
    expect.objectContaining({
      url: expect.stringMatching(/\/call\/fail$/u) as unknown,
      body: expect.objectContaining({ disposition: "failed" }) as unknown,
    }),
  ]);
});

test.each(["buffer", "queue"])(
  "a merged arc update retargets to %s and reweights the arc in one call, with one revision before and one after",
  async (newPlaceId) => {
    const { before, definition, revision, result } = await (
      await runIssuedCall(
        "petrinaut_update_arc",
        {
          editor_id: hashProcessEditorId,
          transitionId: "serve",
          arcDirection: "input",
          placeId: "queue",
          newPlaceId,
          weight: 3,
        },
        { initial: servedNet },
      )
    ).outcome();
    expect(definition.transitions[0]?.inputArcs).toEqual([
      { placeId: toPetrinautId(newPlaceId), weight: 3, type: "standard" },
    ]);
    expect(result?.output).toMatchObject({ applied: true });
    const metadata = result?.metadata as ClientToolResultMetadata | undefined;
    expect(metadata?.documentRevision).toEqual({
      before,
      after: revision,
    });
    expect(revision).not.toBe(before);
    expect(metadata?.readBack?.transitions[0]?.inputArcs).toEqual([
      { placeId: toPetrinautId(newPlaceId), weight: 3, type: "standard" },
    ]);
  },
);

test("a merged arc update whose retarget fails changes nothing, its reweight included", async () => {
  const { before, definition, definitionBefore, revision, failure } = await (
    await runIssuedCall(
      "petrinaut_update_arc",
      {
        editor_id: hashProcessEditorId,
        transitionId: "serve",
        arcDirection: "input",
        placeId: "queue",
        newPlaceId: "missing",
        weight: 3,
      },
      { initial: servedNet },
    )
  ).outcome();
  expect(failure).toBeInstanceOf(Error);
  expect(revision).toBe(before);
  expect(definition).toEqual(definitionBefore);

  // A missing source arc also leaves an existing arc at the destination untouched.
  const missingSource = await (
    await runIssuedCall(
      "petrinaut_update_arc",
      {
        editor_id: hashProcessEditorId,
        transitionId: "serve",
        arcDirection: "input",
        placeId: "buffer",
        newPlaceId: "queue",
        weight: 3,
      },
      { initial: servedNet },
    )
  ).outcome();
  expect(missingSource.result?.output).toMatchObject({ applied: false });
  expect(missingSource.revision).toBe(missingSource.before);
  expect(missingSource.definition).toEqual(missingSource.definitionBefore);
});

test("a HASH remove waits on the destructive-edit card, which offers Always allow, and runs once allowed", async () => {
  const coordinator = createBrunchMutationApprovalCoordinator();
  const input = { editor_id: hashProcessEditorId, placeId: "queue" };
  const { outcome } = await runIssuedCall("petrinaut_remove_place", input, {
    initial: servedNet,
    admit: createBrunchMutationAdmission({
      approval: coordinator,
      readDefinition: () => undefined,
      netIsAsModelBuiltIt: () => false,
      forgetModelChange: () => {},
    }),
  });
  await vi.waitFor(() => expect(coordinator.hasPending("call")).toBe(true));
  const Card = createBrunchMutationApprovalWidget("petrinaut_remove_place");
  const net = createPetrinaut({
    document: createJsonDocHandle({ initial: structuredClone(servedNet) }),
  }).definition;
  render(
    <Card
      args={input}
      net={net}
      result={undefined}
      status={{ type: "requires-action", reason: "tool-calls" }}
      addResult={vi.fn()}
      respondToApproval={vi.fn()}
      approval={{
        id: "call",
        options: approvalOptionsFor("petrinaut_remove_place").map((kind) => ({
          id: kind,
          kind,
        })),
      }}
      toolCallId="call"
    />,
  );
  expect(screen.getByText("Remove place — Queue")).not.toBeNull();
  expect(screen.getByRole("button", { name: "Always allow" })).not.toBeNull();
  coordinator.resolve("call", "allow-once");
  const { definition, result } = await outcome();
  expect(result?.output).toMatchObject({ applied: true });
  expect(definition.places.map(({ name }) => name)).toEqual(["Buffer"]);
  // Its arc went with it.
  expect(definition.transitions[0]?.inputArcs).toEqual([]);
});

test("petrinaut_get_net reads the net at the detail asked for, with its title and the revision it observed", async () => {
  const readAt = async (detail: string) =>
    (
      await runIssuedCall(
        "petrinaut_get_net",
        { editor_id: hashProcessEditorId, detail },
        { initial: servedNet, editor: { title: "Replenishment" } },
      )
    ).outcome();
  const transitionAt = async (detail: string) => {
    const { result, before } = await readAt(detail);
    expect(result?.output).toMatchObject({ title: "Replenishment" });
    expect(
      (result?.metadata as ClientToolResultMetadata | undefined)
        ?.documentRevision,
    ).toEqual({ before });
    return (
      result?.output as
        | { definition: { transitions: Record<string, unknown>[] } }
        | undefined
    )?.definition.transitions[0];
  };
  const outline = await transitionAt("outline");
  expect(outline).toMatchObject({ name: "Serve" });
  expect(outline).not.toHaveProperty("lambdaCode");
  expect(outline).not.toHaveProperty("x");
  const structure = await transitionAt("structure");
  expect(structure).toHaveProperty("lambdaCode");
  expect(structure).not.toHaveProperty("x");
  expect(await transitionAt("full")).toHaveProperty("x");
});

test("petrinaut_read_guide returns the user-guide page readPetrinautDoc returns, Brunch's own assistant page included", async () => {
  const readPage = async (doc: string) =>
    (
      await (
        await runIssuedCall("petrinaut_read_guide", {
          editor_id: hashProcessEditorId,
          doc,
        })
      ).outcome()
    ).result?.output;
  const simulation = await readPage("simulation");
  expect(simulation).toBe(readUserGuidePage("simulation"));
  expect(simulation).toBeTypeOf("string");
  expect(simulation).toContain("#");
  expect(await readPage("ai-assistant")).toBe(
    readUserGuidePage("ai-assistant"),
  );
});

test("petrinaut_read_guide naming an editor the page doesn't show fails as started", async () => {
  const { failure, posted } = await (
    await runIssuedCall("petrinaut_read_guide", {
      editor_id: "another-editor",
      doc: "simulation",
    })
  ).outcome();
  expect(failure).toBeInstanceOf(Error);
  expect(posted).toEqual([
    expect.objectContaining({
      url: expect.stringMatching(/\/call\/fail$/u) as unknown,
      body: expect.objectContaining({ disposition: "failed" }) as unknown,
    }),
  ]);
});

test("petrinaut_get_diagnostics reports the editor's diagnostics", async () => {
  const { result } = await (
    await runIssuedCall("petrinaut_get_diagnostics", {
      editor_id: hashProcessEditorId,
    })
  ).outcome();
  expect(result?.output).toBe("No diagnostics");
});

test("petrinaut_set_net_title renames the net, and a read-only editor refuses it", async () => {
  const setTitle = vi.fn<(title: string) => void>();
  const renamed = await (
    await runIssuedCall(
      "petrinaut_set_net_title",
      { editor_id: hashProcessEditorId, title: "Replenishment" },
      { editor: { title: "Untitled", setTitle } },
    )
  ).outcome();
  expect(setTitle).toHaveBeenCalledWith("Replenishment");
  expect(renamed.result?.output).toEqual({
    applied: true,
    title: 'Renamed net to "Replenishment"',
    detail: "Previous title: Untitled",
  });
  const refused = await (
    await runIssuedCall(
      "petrinaut_set_net_title",
      { editor_id: hashProcessEditorId, title: "Replenishment" },
      {
        editor: {
          setTitle,
          refusal: () => ({ kind: "host-readonly" }),
        },
      },
    )
  ).outcome();
  expect(refused.result?.output).toMatchObject({
    applied: false,
    blocked: "host-readonly",
  });
  expect(setTitle).toHaveBeenCalledOnce();
});

test("petrinaut_layout_auto lays the net out at once", async () => {
  const { result } = await (
    await runIssuedCall(
      "petrinaut_layout_auto",
      { editor_id: hashProcessEditorId },
      { initial: servedNet },
    )
  ).outcome();
  expect(result?.output).toMatchObject({ applied: true });
});

/** `servedNet` with a scenario and a metric of the given code. */
const measuredNet = (metricCode: string): SDCPN => ({
  ...servedNet,
  scenarios: [
    {
      id: "scenario-1",
      name: "Base",
      scenarioParameters: [],
      parameterOverrides: {},
      initialState: { type: "per_place", content: { queue: "3" } },
    },
  ],
  metrics: [{ id: "metric-1", name: "QueueLength", code: metricCode }],
});
const experimentRequest = {
  name: "Queue study",
  scenarioId: "scenario-1",
  scenarioParameterValues: {},
  runCount: 2,
  seed: 1,
  dt: 0.1,
  maxTime: 10,
  metricIds: ["metric-1"],
  execution: { mode: "simulate" },
};

test("petrinaut_create_experiment runs the experiment through the editor and settles with its result", async () => {
  const experimentResult: PetrinautExperimentResult = {
    status: "complete",
    experimentId: "experiment-1",
    name: "Queue study",
    runsCompleted: 2,
    metrics: [],
  };
  const runExperiment = vi.fn(async () => experimentResult);
  const { result, before, revision, failure } = await (
    await runIssuedCall(
      "petrinaut_create_experiment",
      { editor_id: hashProcessEditorId, ...experimentRequest },
      {
        initial: measuredNet("return state.places.Queue.count;"),
        editor: { runExperiment },
      },
    )
  ).outcome();
  expect(failure).toBeUndefined();
  expect(runExperiment).toHaveBeenCalledWith(
    petrinautExperimentRequestSchema.parse(experimentRequest),
    expect.objectContaining({ signal: expect.any(AbortSignal) as unknown }),
  );
  expect(result?.output).toEqual(experimentResult);
  expect(revision).toBe(before);
});

/** A settled record of `experimentResult`'s run with no metrics, named `name`. */
const settledRecord = (name: string): ExperimentRecord => ({
  id: "experiment-1",
  name,
  createdAt: 0,
  scenarioId: "scenario-1",
  scenarioName: "Base",
  runCount: 2,
  seed: 1,
  dt: 0.1,
  clock: "time",
  maxTime: 10,
  status: "complete",
  error: null,
  metricSpecs: [],
  computeBackend: "cpu",
  computeBackendFallbackReason: null,
  simulatorLabel: "JS fixed step",
  startedAt: 0,
  finishedAt: 1,
  progress: null,
  metricFrames: [],
  latestMetricFramesById: {},
  parameterAxes: [],
  sweep: null,
  sweepBatches: [],
  scenarioParameterValues: {},
  constraints: [],
  constraintPolicy: null,
  scenario: null,
});

const completeResult: PetrinautExperimentResult = {
  status: "complete",
  experimentId: "experiment-1",
  name: "Queue study",
  runsCompleted: 2,
  metrics: [],
};

const runComplete = async (records: readonly ExperimentRecord[]) =>
  (
    await runIssuedCall(
      "petrinaut_create_experiment",
      { editor_id: hashProcessEditorId, ...experimentRequest },
      {
        initial: measuredNet("return state.places.Queue.count;"),
        editor: {
          runExperiment: vi.fn(async () => completeResult),
          records: createReadableStore(records),
        },
      },
    )
  ).outcome();

test("a complete run with no record has no summary, and its metadata says the copy is left out for want of one", async () => {
  const { result, failure, handed } = await runComplete([]);
  expect(failure).toBeUndefined();
  expect(handed).toEqual({ runOmitted: "no-record" });
  expect(result?.output).toEqual(completeResult);
  expect(result?.metadata).not.toHaveProperty("run");
  expect(result?.metadata).toMatchObject({ runOmitted: "no-record" });
});

test("a complete run whose copy doesn't fit keeps its summary, and its metadata says the copy is left out for its size", async () => {
  // A name alone past the copy's 64 KB limit.
  const { result, failure, handed } = await runComplete([
    settledRecord("Q".repeat(70_000)),
  ]);
  expect(failure).toBeUndefined();
  expect(handed).toEqual({ runOmitted: "too-large" });
  expect(result?.output).toMatchObject({
    ...completeResult,
    summary: expect.stringContaining("2 runs.") as unknown,
  });
  expect(result?.metadata).not.toHaveProperty("run");
  expect(result?.metadata).toMatchObject({ runOmitted: "too-large" });
});

test("a complete run whose copy fits hands the copy and no omission", async () => {
  const { result, handed } = await runComplete([settledRecord("Queue study")]);
  expect(handed).toEqual({
    run: expect.objectContaining({
      format: "brunch.petrinaut-run/1",
    }) as unknown,
  });
  expect(result?.metadata).toMatchObject({
    run: { format: "brunch.petrinaut-run/1" },
  });
  expect(result?.metadata).not.toHaveProperty("runOmitted");
});

test("a complete run whose summary throws returns its result with a summary of the result's fields and keeps its copy", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  const failure = new Error("The summary broke.");
  vi.mocked(summariseRun).mockImplementationOnce(() => {
    throw failure;
  });
  const metrics = [{ id: "metric-1", label: "Queue length", value: 3.14159 }];
  const { result, failure: callFailure } = await (
    await runIssuedCall(
      "petrinaut_create_experiment",
      { editor_id: hashProcessEditorId, ...experimentRequest },
      {
        initial: measuredNet("return state.places.Queue.count;"),
        editor: {
          runExperiment: vi.fn(async () => ({ ...completeResult, metrics })),
          records: createReadableStore([settledRecord("Queue study")]),
        },
      },
    )
  ).outcome();
  expect(callFailure).toBeUndefined();
  expect(result?.output).toEqual({
    ...completeResult,
    metrics,
    summary:
      "**Queue study**, 2 runs. The run finished, but its full summary could not be built; these are the metric values its result reports.\n\n- **Queue length**: 3.142",
  });
  expect(result?.metadata).toMatchObject({
    run: { format: "brunch.petrinaut-run/1" },
  });
  expect(logged).toHaveBeenCalledWith(expect.any(String), failure);
  logged.mockRestore();
});

test("a complete run whose packing throws keeps its summary, and its metadata says the copy is left out because it failed", async () => {
  const logged = vi.spyOn(console, "error").mockImplementation(() => {});
  const failure = new Error("The packing broke.");
  vi.mocked(packRunWithin).mockImplementationOnce(() => {
    throw failure;
  });
  const {
    result,
    failure: callFailure,
    handed,
  } = await runComplete([settledRecord("Queue study")]);
  expect(callFailure).toBeUndefined();
  expect(handed).toEqual({ runOmitted: "failed" });
  expect(result?.output).toMatchObject({
    ...completeResult,
    summary: expect.stringMatching(
      /^\*\*Queue study\*\*, 2 runs\.$/u,
    ) as unknown,
  });
  expect(result?.metadata).not.toHaveProperty("run");
  expect(result?.metadata).toMatchObject({ runOmitted: "failed" });
  expect(logged).toHaveBeenCalledWith(expect.any(String), failure);
  logged.mockRestore();
});

test("a cancelled run's output is Petrinaut's result alone and its metadata holds no copy", async () => {
  const cancelled: PetrinautExperimentResult = {
    status: "cancelled",
    experimentId: "experiment-1",
    name: "Queue study",
    runsCompleted: 1,
    metrics: [],
  };
  const runExperiment = vi.fn(async () => cancelled);
  const { result, failure, handed } = await (
    await runIssuedCall(
      "petrinaut_create_experiment",
      { editor_id: hashProcessEditorId, ...experimentRequest },
      {
        initial: measuredNet("return state.places.Queue.count;"),
        editor: { runExperiment },
      },
    )
  ).outcome();
  expect(failure).toBeUndefined();
  expect(result?.output).toEqual(cancelled);
  expect(handed).toBeUndefined();
  expect(result?.metadata).not.toHaveProperty("run");
  expect(result?.metadata).toHaveProperty("documentRevision");
});

test("petrinaut_create_experiment starts nothing when a metric doesn't compile and settles with the errors", async () => {
  const runExperiment = vi.fn<() => Promise<PetrinautExperimentResult>>(
    async () => {
      throw new Error("The experiment should not run.");
    },
  );
  const { result, failure } = await (
    await runIssuedCall(
      "petrinaut_create_experiment",
      { editor_id: hashProcessEditorId, ...experimentRequest },
      {
        initial: measuredNet("return state.places.Queue.count +;"),
        editor: { runExperiment },
      },
    )
  ).outcome();
  expect(failure).toBeUndefined();
  expect(runExperiment).not.toHaveBeenCalled();
  expect(result?.output).toEqual({
    status: "error",
    experimentId: null,
    name: "Queue study",
    message:
      'The experiment did not start because its code does not compile:\nMetric "QueueLength" did not compile: Expression expected.',
    runsCompleted: 0,
    metrics: [],
  });
});

test("the revision chain survives a reload through a settled HASH Petrinaut change in history", async () => {
  const replay = await issuedCanonicalCallsFromHistory({
    snapshot: {
      messages: [
        {
          role: "assistant",
          purpose: "assistant",
          parts: [
            {
              type: "dynamic-tool",
              toolName: "petrinaut_create_place",
              toolCallId: "create",
              state: "output-available",
              input: { editor_id: hashProcessEditorId, ...place },
              output: {
                brunchBrowserResult: true,
                output: {},
                metadata: {
                  documentRevision: {
                    before: "r-seen",
                    after: documentRevisionOf(emptyNet),
                  },
                },
              },
            },
          ],
        },
      ],
    } as never,
  });
  const host = createCanonicalPetrinautHostTools({
    handle: createJsonDocHandle({
      id: "document",
      initial: structuredClone(emptyNet),
      capabilities: { disabledExtensions: [] },
    }),
    readTitle: () => "Untitled",
    replayReadiness: { status: "ready", replay },
  });
  expect(host.acceptsRevision("r-seen")).toBe(true);
  expect(host.acceptsRevision("r-other")).toBe(false);
});
