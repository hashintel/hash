import { expect, test } from "vitest";

import {
  canZerothCompile,
  describeZerothConnection,
  idleZerothConnection,
  isZerothConnectionOpen,
  reduceZerothConnection,
  type ZerothConnection,
  type ZerothConnectionEvent,
  type ZerothStatusMessage,
} from "./connection";

import type { ZerothHello } from "@local/petrinaut-zeroth";

const hello: ZerothHello = {
  service: "petrinaut-zeroth",
  version: "0.1.0",
  protocol: 1,
  capabilities: [],
};

const helloMessage = (from: ZerothHello = hello): ZerothConnectionEvent => ({
  type: "message",
  message: { channel: "petrinaut-zeroth", type: "hello", hello: from },
});

const unreachable: ZerothStatusMessage = {
  channel: "petrinaut-zeroth",
  type: "unreachable",
};

const after = (...events: ZerothConnectionEvent[]): ZerothConnection =>
  events.reduce(reduceZerothConnection, idleZerothConnection);

test("an opened bridge window that reports connects", () => {
  expect(after({ type: "opened" })).toEqual({ status: "connecting" });
  expect(after({ type: "opened" }, helloMessage())).toEqual({
    status: "connected",
    hello,
  });
});

test("the hello of every heartbeat keeps the same connection", () => {
  const connected = after({ type: "opened" }, helloMessage());

  expect(reduceZerothConnection(connected, helloMessage({ ...hello }))).toBe(
    connected,
  );
  expect(
    reduceZerothConnection(
      connected,
      helloMessage({ ...hello, capabilities: ["simulate"] }),
    ),
  ).toEqual({
    status: "connected",
    hello: { ...hello, capabilities: ["simulate"] },
  });
});

test("a blocked window, and a window that never reports, fail with their reason", () => {
  expect(after({ type: "blocked" })).toEqual({
    status: "failed",
    failure: { kind: "popup-blocked" },
  });
  expect(after({ type: "opened" }, { type: "timed-out" })).toEqual({
    status: "failed",
    failure: { kind: "no-answer" },
  });
});

test("a late timeout leaves a connection alone", () => {
  const connected = after({ type: "opened" }, helloMessage());

  expect(reduceZerothConnection(connected, { type: "timed-out" })).toBe(
    connected,
  );
});

test("a CLI that stops answering fails, and reconnects when it answers again", () => {
  const stopped = after({ type: "opened" }, helloMessage(), {
    type: "message",
    message: unreachable,
  });

  expect(stopped).toEqual({
    status: "failed",
    failure: { kind: "cli-stopped" },
  });
  expect(reduceZerothConnection(stopped, helloMessage())).toEqual({
    status: "connected",
    hello,
  });
});

test("a CLI on another protocol is refused, with its protocol", () => {
  expect(
    after({ type: "opened" }, helloMessage({ ...hello, protocol: 2 })),
  ).toEqual({
    status: "failed",
    failure: { kind: "unsupported-protocol", protocol: 2 },
  });
});

test("a closed window ends the connection, and what it posted before closing is ignored", () => {
  const closed = after({ type: "opened" }, helloMessage(), { type: "closed" });

  expect(closed).toEqual({ status: "idle" });
  expect(reduceZerothConnection(closed, helloMessage())).toBe(closed);
});

test("the next action is to disconnect while a bridge window is open", () => {
  expect(
    [
      after(),
      after({ type: "opened" }),
      after({ type: "opened" }, helloMessage()),
      after({ type: "opened" }, { type: "message", message: unreachable }),
      after({ type: "opened" }, { type: "timed-out" }),
      after({ type: "blocked" }),
    ].map(isZerothConnectionOpen),
  ).toEqual([false, true, true, true, false, false]);
});

test("every state reads as a label and a sentence", () => {
  expect(describeZerothConnection(after()).label).toBe("Not connected");
  expect(
    describeZerothConnection(after({ type: "opened" }, helloMessage())),
  ).toEqual({
    label: "Connected",
    detail: "Zeroth CLI 0.1.0 is running on this computer.",
  });
  expect(
    describeZerothConnection(
      after({ type: "opened" }, helloMessage({ ...hello, protocol: 2 })),
    ).detail,
  ).toBe(
    "The Zeroth CLI speaks protocol 2 and this plugin speaks protocol 1. Update the older of the two.",
  );
});

test("only a connected CLI that names the capability compiles", () => {
  const compiling = { ...hello, capabilities: ["compile"] };

  expect(
    [
      after(),
      after({ type: "opened" }, helloMessage()),
      after({ type: "opened" }, helloMessage(compiling)),
      after({ type: "opened" }, helloMessage(compiling), {
        type: "message",
        message: unreachable,
      }),
    ].map(canZerothCompile),
  ).toEqual([false, false, true, false]);
});
