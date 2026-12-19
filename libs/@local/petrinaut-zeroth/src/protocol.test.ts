import { expect, test } from "vitest";

import {
  parseZerothBridgeMessage,
  parseZerothHello,
  parseZerothRequest,
  parseZerothResponse,
  zerothBridgeUrl,
  type ZerothHello,
} from "./protocol";

const hello: ZerothHello = {
  service: "petrinaut-zeroth",
  version: "0.1.0",
  protocol: 1,
  capabilities: [],
};

test("the bridge address carries the page's origin", () => {
  expect(zerothBridgeUrl("https://demo.petrinaut.org")).toBe(
    "http://127.0.0.1:4930/bridge?origin=https%3A%2F%2Fdemo.petrinaut.org",
  );
});

test("a hello is read from untrusted data, without its unknown keys", () => {
  expect(parseZerothHello({ ...hello, extra: true })).toEqual(hello);
});

test.each([
  ["another service", { ...hello, service: "something-else" }],
  ["a version that is not text", { ...hello, version: 1 }],
  ["a fractional protocol", { ...hello, protocol: 1.5 }],
  ["a capability that is not text", { ...hello, capabilities: [1] }],
  ["no object", "hello"],
])("a hello with %s is refused", (_name, value) => {
  expect(parseZerothHello(value)).toBeNull();
});

test("both bridge messages are read", () => {
  expect(
    parseZerothBridgeMessage({
      channel: "petrinaut-zeroth",
      type: "hello",
      hello,
    }),
  ).toEqual({ channel: "petrinaut-zeroth", type: "hello", hello });
  expect(
    parseZerothBridgeMessage({
      channel: "petrinaut-zeroth",
      type: "unreachable",
    }),
  ).toEqual({ channel: "petrinaut-zeroth", type: "unreachable" });
});

const file = {
  name: "net.py",
  text: "net = None\n",
  issues: [{ subject: "Place A", message: "It is not in the file." }],
};

test("a response is read with the id of its request", () => {
  const response = { ok: true, kind: "compile", file };

  expect(
    parseZerothBridgeMessage({
      channel: "petrinaut-zeroth",
      type: "response",
      id: 7,
      response: { ...response, more: 1 },
    }),
  ).toEqual({ channel: "petrinaut-zeroth", type: "response", id: 7, response });
  expect(parseZerothResponse({ ok: false, message: "No." })).toEqual({
    ok: false,
    message: "No.",
  });
});

test.each([
  ["no message on a refusal", { ok: false }],
  ["an unknown kind", { ok: true, kind: "run", file }],
  ["a file without text", { ok: true, kind: "compile", file: { name: "a" } }],
  [
    "an issue that is not text",
    { ok: true, kind: "compile", file: { ...file, issues: [{ subject: 1 }] } },
  ],
])("a response with %s is refused", (_name, value) => {
  expect(parseZerothResponse(value)).toBeNull();
});

test("a request is read with its net as it came, and anything else refused", () => {
  expect(parseZerothRequest({ kind: "compile", net: { places: [] } })).toEqual({
    kind: "compile",
    net: { places: [] },
  });
  expect(parseZerothRequest({ kind: "compile" })).toBeNull();
  expect(parseZerothRequest({ kind: "run", net: {} })).toBeNull();
});

test.each([
  ["another channel", { channel: "other", type: "unreachable" }],
  ["an unknown type", { channel: "petrinaut-zeroth", type: "run" }],
  [
    "a hello that does not parse",
    { channel: "petrinaut-zeroth", type: "hello", hello: {} },
  ],
  ["no object", null],
])("a message with %s is refused", (_name, data) => {
  expect(parseZerothBridgeMessage(data)).toBeNull();
});
