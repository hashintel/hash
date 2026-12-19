import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { createReadableStore, type SDCPN } from "@hashintel/petrinaut-core";

import { createZerothFileSync, zerothFileDelayMs } from "./file-sync";

import type { ZerothConnection } from "./connection";
import type {
  ZerothFile,
  ZerothRequest,
  ZerothResponse,
} from "@local/petrinaut-zeroth";

/** When the fake clock starts. */
const start = new Date(2026, 11, 15, 14, 0, 0).getTime();

beforeEach(() => {
  vi.useFakeTimers({ now: start });
});

afterEach(() => {
  vi.useRealTimers();
});

const connectedWith = (capabilities: string[]): ZerothConnection => ({
  status: "connected",
  hello: {
    service: "petrinaut-zeroth",
    version: "0.2.0",
    protocol: 1,
    capabilities,
  },
});

const netNamed = (name: string) => ({ description: name }) as SDCPN;

const fileOf = (text: string): ZerothFile => ({
  name: "net.py",
  text,
  issues: [],
});

/** A sync over a bridge whose CLI answers each net with a file of its description. */
const setUp = (connection = connectedWith(["compile"])) => {
  const connectionStore = createReadableStore(connection);
  const answers: ((response: ZerothResponse) => void)[] = [];
  const request = vi.fn(
    (_request: ZerothRequest) =>
      new Promise<ZerothResponse>((resolve) => {
        answers.push(resolve);
      }),
  );
  const net = createReadableStore(netNamed("first"));
  const sync = createZerothFileSync(
    { connection: connectionStore, request },
    globalThis,
  );
  /** Answers the request sent `index`-th with the file of the net it carried. */
  const answer = async (index: number) => {
    const sent = request.mock.calls[index]?.[0].net as SDCPN;
    answers[index]?.({
      ok: true,
      kind: "compile",
      file: fileOf(`# ${sent.description}\n`),
    });
    await vi.advanceTimersByTimeAsync(0);
  };
  return { answer, answers, connectionStore, net, request, sync };
};

test("the net is sent as soon as it is watched, and its file kept", async () => {
  const { answer, net, request, sync } = setUp();

  sync.watch(net);
  expect(sync.file.get()).toEqual({ status: "compiling", file: null });
  await vi.advanceTimersByTimeAsync(0);

  expect(request).toHaveBeenCalledExactlyOnceWith({
    kind: "compile",
    net: net.get(),
  });
  await answer(0);
  expect(sync.file.get()).toMatchObject({
    status: "ready",
    file: fileOf("# first\n"),
  });
});

test("a run of changes is sent once, after the net has rested", async () => {
  const { answer, net, request, sync } = setUp();
  sync.watch(net);
  await vi.advanceTimersByTimeAsync(0);
  await answer(0);

  net.set(netNamed("second"));
  await vi.advanceTimersByTimeAsync(zerothFileDelayMs - 1);
  net.set(netNamed("third"));
  await vi.advanceTimersByTimeAsync(zerothFileDelayMs - 1);

  expect(request).toHaveBeenCalledTimes(1);
  // The file of the net before stays on screen meanwhile.
  expect(sync.file.get()).toEqual({
    status: "compiling",
    file: fileOf("# first\n"),
  });

  await vi.advanceTimersByTimeAsync(1);
  expect(request).toHaveBeenCalledTimes(2);
  await answer(1);
  expect(sync.file.get()).toMatchObject({
    status: "ready",
    file: fileOf("# third\n"),
  });
});

test("an answer that arrives after the net moved on is dropped", async () => {
  const { answer, net, request, sync } = setUp();
  sync.watch(net);
  await vi.advanceTimersByTimeAsync(0);

  net.set(netNamed("second"));
  await answer(0);
  expect(sync.file.get()).toEqual({ status: "compiling", file: null });

  await vi.advanceTimersByTimeAsync(zerothFileDelayMs);
  expect(request).toHaveBeenCalledTimes(2);
  await answer(1);
  expect(sync.file.get()).toMatchObject({
    status: "ready",
    file: fileOf("# second\n"),
  });
});

test("an edit that changes nothing in the file keeps the file, with the time of the new answer", async () => {
  const { answers, net, sync } = setUp();
  sync.watch(net);
  await vi.advanceTimersByTimeAsync(0);
  answers[0]?.({ ok: true, kind: "compile", file: fileOf("same\n") });
  await vi.advanceTimersByTimeAsync(0);
  const first = sync.file.get();

  net.set(netNamed("moved"));
  await vi.advanceTimersByTimeAsync(zerothFileDelayMs);
  answers[1]?.({ ok: true, kind: "compile", file: fileOf("same\n") });
  await vi.advanceTimersByTimeAsync(0);

  const second = sync.file.get();
  expect(first).toEqual({ status: "ready", file: fileOf("same\n"), at: start });
  // The answer's time still moves on, so the panel shows that the net was sent.
  expect(second).toHaveProperty("at", start + zerothFileDelayMs);
  expect(second).toHaveProperty("file", fileOf("same\n"));
  expect(
    "file" in second && "file" in first && second.file === first.file,
  ).toBe(true);
});

test("a refusal is shown with its reason", async () => {
  const { answers, net, sync } = setUp();
  sync.watch(net);
  await vi.advanceTimersByTimeAsync(0);

  answers[0]?.({ ok: false, message: "The Zeroth CLI did not answer." });
  await vi.advanceTimersByTimeAsync(0);

  expect(sync.file.get()).toEqual({
    status: "failed",
    message: "The Zeroth CLI did not answer.",
  });
});

test("nothing is sent until a CLI that compiles is connected, and the file goes when it leaves", async () => {
  const { answer, connectionStore, net, request, sync } = setUp({
    status: "idle",
  });
  sync.watch(net);
  net.set(netNamed("second"));
  await vi.advanceTimersByTimeAsync(zerothFileDelayMs);
  expect(request).not.toHaveBeenCalled();
  expect(sync.file.get()).toEqual({ status: "none" });

  connectionStore.set(connectedWith([]));
  await vi.advanceTimersByTimeAsync(zerothFileDelayMs);
  expect(request).not.toHaveBeenCalled();

  connectionStore.set(connectedWith(["compile"]));
  await vi.advanceTimersByTimeAsync(0);
  expect(request).toHaveBeenCalledTimes(1);
  await answer(0);
  expect(sync.file.get().status).toBe("ready");

  connectionStore.set({ status: "failed", failure: { kind: "cli-stopped" } });
  expect(sync.file.get()).toEqual({ status: "none" });
});

test("a stopped watch sends nothing more and drops what is on its way", async () => {
  const { answer, net, request, sync } = setUp();
  const stop = sync.watch(net);
  await vi.advanceTimersByTimeAsync(0);

  stop();
  await answer(0);
  net.set(netNamed("second"));
  await vi.advanceTimersByTimeAsync(zerothFileDelayMs);

  expect(request).toHaveBeenCalledTimes(1);
  expect(sync.file.get()).toEqual({ status: "none" });
});
