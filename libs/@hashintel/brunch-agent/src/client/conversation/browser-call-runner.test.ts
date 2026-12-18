import { afterEach, expect, test, vi } from "vitest";

import { canonicalContent } from "@hashintel/brunch-agent";

import {
  createBrunchMutationAdmission,
  createBrunchMutationApprovalCoordinator,
} from "../../ui/tools/brunch-mutation-approval";
import { createInBandBrowserCalls } from "../tools/in-band-browser-call";
import { createBrowserCallRunner } from "./browser-call-runner";

import type { RunnableBrowserCall } from "./conversation-backend";
import type { StartedCallStatus } from "./reduce-conversation";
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
