import { afterEach, expect, test, vi } from "vitest";

import { canonicalContent } from "@hashintel/brunch-agent";

import { createInBandBrowserCalls } from "../tools/in-band-browser-call";
import {
  createBrunchMutationAdmission,
  createBrunchMutationApprovalCoordinator,
} from "../ui/cards/brunch-mutation-approval";
import { createBrowserCallRunner } from "./browser-call-runner";

import type { RunnableBrowserCall } from "./server-adapter";
import type { StartedCallStatus } from "./transition";
import type { FlueClient } from "@flue/sdk";

afterEach(() => vi.unstubAllGlobals());

const call = {
  toolCallId: "call-1",
  toolName: "readNetOutline",
  submissionId: "submission-1",
  input: {},
};

/**
 * A runner whose `run` waits until the test aborts the call, then throws what
 * `thrown` gives it for the call's signal.
 */
const runnerThrowing = (thrown: (signal: AbortSignal) => unknown) => {
  const started = Promise.withResolvers<void>();
  const settled = Promise.withResolvers<void>();
  const onStatus = vi.fn<(id: string, status: StartedCallStatus) => void>();
  const onError = vi.fn<(error: unknown) => void>();
  const runner = createBrowserCallRunner({
    run: async ({ signal }: RunnableBrowserCall) => {
      started.resolve();
      try {
        await new Promise((resolve) => {
          signal.addEventListener("abort", resolve, { once: true });
        });
        throw thrown(signal);
      } finally {
        setTimeout(settled.resolve, 0);
      }
    },
    execute: async () => undefined,
    onStatus,
    onError,
  });
  runner.start(call);
  return {
    runner,
    started: started.promise,
    settled: settled.promise,
    onStatus,
    onError,
  };
};

test("a call the record ended with an error still reports its own error after the abort", async () => {
  const own = new Error("The editor rejected the change.");
  const { runner, started, settled, onStatus, onError } = runnerThrowing(
    () => own,
  );
  await started;
  runner.abort("call-1", { reportsError: true });
  await settled;
  expect(onError).toHaveBeenCalledExactlyOnceWith(own);
  expect(onStatus.mock.calls).toEqual([["call-1", "running"]]);
});

test("the abort itself is never reported", async () => {
  const { runner, started, settled, onError } = runnerThrowing(
    (signal) => signal.reason,
  );
  await started;
  runner.abort("call-1", { reportsError: true });
  await settled;
  expect(onError).not.toHaveBeenCalled();
});

test("an AbortError thrown while the call is aborted counts as the abort itself", async () => {
  const { runner, started, settled, onError } = runnerThrowing(
    () => new DOMException("The operation was aborted.", "AbortError"),
  );
  await started;
  runner.abort("call-1", { reportsError: true });
  await settled;
  expect(onError).not.toHaveBeenCalled();
});

test("nothing is reported after a call is aborted by a Stop or leave", async () => {
  const { runner, started, settled, onStatus, onError } = runnerThrowing(
    () => new Error("The editor gave up when the call was stopped."),
  );
  await started;
  runner.abort("call-1");
  await settled;
  expect(onError).not.toHaveBeenCalled();
  expect(onStatus.mock.calls).toEqual([["call-1", "running"]]);
});

test("a call stopped after the person allows it, while its admission is still resolving, never starts and posts nothing", async () => {
  const binding = { conversationId: "conversation", documentId: "document" };
  const removal = {
    toolCallId: "call-remove",
    toolName: "removePlace",
    submissionId: "submission-1",
    input: { placeId: "place-1" },
  };
  const posted: string[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (url, init) => {
      if (init?.method === "POST") {
        posted.push(typeof url === "string" ? url : "");
        return new Response(null, { status: 200 });
      }
      return Response.json({
        capability: "capability",
        binding: canonicalContent(binding),
        toolName: removal.toolName,
        input: removal.input,
      });
    }),
  );
  const coordinator = createBrunchMutationApprovalCoordinator();
  const calls = createInBandBrowserCalls({
    client: Promise.resolve({
      url: "http://brunch.local/agents/petrinaut/instance",
    } as FlueClient),
    actorKey: "owner",
    binding,
    metadataFor: () => undefined,
    prepareInput: () => {},
    admit: createBrunchMutationAdmission({
      approval: coordinator,
      readDefinition: () => undefined,
      netIsAsModelBuiltIt: () => false,
      forgetModelChange: () => {},
    }),
    acceptsRevision: () => true,
  });
  let running: Promise<void> | undefined;
  const execute = vi.fn(async () => ({ applied: true }));
  const onStatus = vi.fn<(id: string, status: StartedCallStatus) => void>();
  const onError = vi.fn<(error: unknown) => void>();
  const runner = createBrowserCallRunner({
    run: (call, executeClaimed) => {
      running = calls.run(call, executeClaimed);
      return running;
    },
    execute,
    onStatus,
    onError,
  });

  runner.start(removal);
  await vi.waitFor(() =>
    expect(coordinator.hasPending(removal.toolCallId)).toBe(true),
  );
  // The person allows the removal and Stop lands before the admission's
  // answer reaches the call.
  expect(coordinator.resolve(removal.toolCallId, "allow-once")).toBe(true);
  runner.abort(removal.toolCallId);
  await running?.catch(() => {});
  await new Promise((resolve) => setTimeout(resolve, 0));

  expect(execute).not.toHaveBeenCalled();
  expect(posted).toEqual([]);
  expect(onError).not.toHaveBeenCalled();
  expect(onStatus.mock.calls).toEqual([["call-remove", "running"]]);
});

/**
 * The runner over real in-band calls, posting to a stubbed server: each
 * result body posted.
 */
const runnerPosting = () => {
  const binding = { conversationId: "conversation", documentId: "document" };
  const posted: unknown[] = [];
  vi.stubGlobal(
    "fetch",
    vi.fn<typeof fetch>(async (url, init) => {
      if (init?.method === "POST") {
        posted.push(await new Request(url, init).json());
        return new Response(null, { status: 200 });
      }
      return Response.json({
        capability: "capability",
        binding: canonicalContent(binding),
        toolName: call.toolName,
        input: call.input,
      });
    }),
  );
  const calls = createInBandBrowserCalls({
    client: Promise.resolve({
      url: "http://brunch.local/agents/petrinaut/instance",
    } as FlueClient),
    actorKey: "owner",
    binding,
    metadataFor: () => undefined,
    prepareInput: () => {},
    admit: async () => ({ admitted: true }),
    acceptsRevision: () => true,
  });
  const onError = vi.fn<(error: unknown) => void>();
  const runUnder = (
    execute: Parameters<typeof createBrowserCallRunner>[0]["execute"],
  ) => {
    let running: Promise<void> | undefined;
    const runner = createBrowserCallRunner({
      run: (issued, executeClaimed) => {
        running = calls.run(issued, executeClaimed);
        return running;
      },
      execute,
      onStatus: () => {},
      onError,
    });
    runner.start(call);
    return vi.waitFor(async () => {
      expect(running).toBeDefined();
      await running;
    });
  };
  return { posted, onError, runUnder };
};

/** A tool's own output whose fields share the result's own names. */
const domainOutput = {
  output: "the tool's own output field",
  metadata: { note: "the tool's own metadata field" },
};

test("a tool's output is posted as it is, its own fields included", async () => {
  const { posted, onError, runUnder } = runnerPosting();
  await runUnder(async () => domainOutput);

  expect(onError).not.toHaveBeenCalled();
  expect(posted).toHaveLength(1);
  expect(posted[0]).toMatchObject({ output: domainOutput });
  expect(posted[0]).not.toHaveProperty("metadata");
});

/**
 * A runner whose `run` waits for `admit(toolCallId)` before it executes the
 * claimed call, and whose `execute` holds each call until `finish(toolCallId)`:
 * the order calls begin executing in, and each call's signal.
 */
const laneRunner = (releasesDocumentLane?: (toolName: string) => boolean) => {
  const admissions = new Map<string, PromiseWithResolvers<void>>();
  const finishes = new Map<string, PromiseWithResolvers<void>>();
  const gate = (
    gates: Map<string, PromiseWithResolvers<void>>,
    toolCallId: string,
  ) => {
    const existing = gates.get(toolCallId);
    if (existing !== undefined) return existing;
    const created = Promise.withResolvers<void>();
    gates.set(toolCallId, created);
    return created;
  };
  const executing: string[] = [];
  const signals = new Map<string, AbortSignal>();
  const onStatus = vi.fn<(id: string, status: StartedCallStatus) => void>();
  const runner = createBrowserCallRunner({
    run: async (issued, executeClaimed) => {
      await gate(admissions, issued.toolCallId).promise;
      await executeClaimed(issued.input);
    },
    execute: async ({ toolCallId, signal }) => {
      executing.push(toolCallId);
      signals.set(toolCallId, signal);
      await gate(finishes, toolCallId).promise;
      return { done: toolCallId };
    },
    ...(releasesDocumentLane === undefined ? {} : { releasesDocumentLane }),
    onStatus,
    onError: () => {},
  });
  const start = (toolCallId: string, toolName: string) =>
    runner.start({
      toolCallId,
      toolName,
      submissionId: "submission-1",
      input: {},
    });
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  return {
    runner,
    start,
    flush,
    executing,
    signals,
    onStatus,
    admit: (toolCallId: string) => gate(admissions, toolCallId).resolve(),
    reject: (toolCallId: string) =>
      gate(admissions, toolCallId).reject(new Error("The person declined.")),
    finish: (toolCallId: string) => gate(finishes, toolCallId).resolve(),
  };
};

test("a tool whose policy releases the document lane frees the lane once it executes, and stays abortable until it settles", async () => {
  const lane = laneRunner((toolName) => toolName === "customLongTool");
  lane.start("experiment", "customLongTool");
  lane.start("read", "getNetCompilationErrors");
  lane.start("edit", "addPlace");
  lane.admit("read");
  lane.admit("edit");
  await lane.flush();
  // Waiting for its admission, the experiment still holds the lane.
  expect(lane.executing).toEqual([]);

  lane.admit("experiment");
  await vi.waitFor(() =>
    expect(lane.executing).toEqual(["experiment", "read"]),
  );
  // The edit after the read still waits for the read.
  await lane.flush();
  expect(lane.executing).toEqual(["experiment", "read"]);
  lane.finish("read");
  await vi.waitFor(() =>
    expect(lane.executing).toEqual(["experiment", "read", "edit"]),
  );

  lane.runner.abort("experiment");
  expect(lane.signals.get("experiment")?.aborted).toBe(true);
});

test("without a policy releasing the lane, even createExperiment holds the lane until it settles", async () => {
  const lane = laneRunner();
  lane.start("read", "createExperiment");
  lane.start("edit", "addPlace");
  lane.admit("read");
  lane.admit("edit");
  await vi.waitFor(() => expect(lane.executing).toEqual(["read"]));
  await lane.flush();
  expect(lane.executing).toEqual(["read"]);
  lane.finish("read");
  await vi.waitFor(() => expect(lane.executing).toEqual(["read", "edit"]));
});

test("a lane-releasing tool stopped or refused before it executes frees the lane once, and never runs", async () => {
  const lane = laneRunner((toolName) => toolName === "createExperiment");
  lane.start("stopped", "createExperiment");
  lane.start("refused", "createExperiment");
  lane.start("read", "getNetCompilationErrors");
  lane.admit("read");
  lane.runner.abort("stopped");
  await lane.flush();
  expect(lane.executing).toEqual([]);
  lane.reject("refused");
  await vi.waitFor(() => expect(lane.executing).toEqual(["read"]));
  lane.finish("read");
  await lane.flush();
  expect(lane.executing).toEqual(["read"]);
  expect(lane.onStatus.mock.calls).toEqual([
    ["refused", "running"],
    ["refused", "failed"],
    ["read", "running"],
    ["read", "done"],
  ]);
});
