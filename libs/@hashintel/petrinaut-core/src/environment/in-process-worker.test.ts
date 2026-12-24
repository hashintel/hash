import { describe, expect, it } from "vitest";

import { createInProcessWorker } from "./in-process-worker";

import type { WorkerThreadRuntime } from "./environment";

type Request = { double: number } | { stop: true };

/** Answers each number with its double, and counts the messages it read. */
const attachDoubler = (read: Request[] = []) => {
  const attach = (runtime: WorkerThreadRuntime<Request, number>) => {
    runtime.onMessage((message) => {
      read.push(message);
      if ("double" in message) {
        runtime.postMessage(message.double * 2);
      }
    });
  };
  return { attach, read };
};

/** Long enough for a message to cross the loopback and its answer to cross back. */
const crossed = async () => {
  for (let hop = 0; hop < 4; hop++) {
    await Promise.resolve();
  }
};

const listen = (worker: ReturnType<typeof createInProcessWorker>) => {
  const heard: unknown[] = [];
  const listener = (event: { data: unknown }) => {
    heard.push(event.data);
  };
  worker.addEventListener("message", listener);
  return { heard, listener };
};

describe("createInProcessWorker", () => {
  it("answers only after postMessage has returned", async () => {
    const worker = createInProcessWorker(attachDoubler().attach);
    const { heard } = listen(worker);

    worker.postMessage({ double: 2 });
    worker.postMessage({ double: 5 });

    expect(heard).toEqual([]);
    await crossed();
    expect(heard).toEqual([4, 10]);
  });

  it("delivers what the protocol posts while it attaches to a listener added afterwards", async () => {
    const worker = createInProcessWorker<never, string>((runtime) => {
      runtime.postMessage("ready");
    });
    const { heard } = listen(worker);

    await crossed();

    expect(heard).toEqual(["ready"]);
  });

  it("stops delivering to a listener that was removed", async () => {
    const worker = createInProcessWorker(attachDoubler().attach);
    const { heard, listener } = listen(worker);

    worker.removeEventListener?.("message", listener);
    worker.postMessage({ double: 2 });
    await crossed();

    expect(heard).toEqual([]);
  });

  it("drops the messages in flight once it is terminated", async () => {
    const { attach, read } = attachDoubler();
    const worker = createInProcessWorker(attach);
    const { heard } = listen(worker);

    worker.postMessage({ double: 2 });
    worker.terminate();
    worker.postMessage({ double: 3 });
    await crossed();

    expect(read).toEqual([]);
    expect(heard).toEqual([]);
  });

  it("hands the protocol the terminating message before it closes", async () => {
    const { attach, read } = attachDoubler();
    const worker = createInProcessWorker(attach, {
      terminateWith: { stop: true },
    });

    worker.postMessage({ double: 2 });
    worker.terminate();

    expect(read).toEqual([{ stop: true }]);
    await crossed();
    expect(read).toEqual([{ stop: true }]);
  });
});
