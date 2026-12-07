import { expect, test, vi } from "vitest";

import { createBrowserCallRunner } from "./browser-call-runner";

import type { RunnableBrowserCall } from "./conversation-backend";
import type { StartedCallStatus } from "./reduce-conversation";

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
