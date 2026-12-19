import { afterEach, beforeEach, expect, test, vi } from "vitest";

/** @vitest-environment jsdom */
import { zerothBridgeOrigin } from "@local/petrinaut-zeroth";

import { createZerothBridge } from "./bridge";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  window.dispatchEvent(new Event("pagehide"));
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const hello = {
  channel: "petrinaut-zeroth",
  type: "hello",
  hello: {
    service: "petrinaut-zeroth",
    version: "0.2.0",
    protocol: 1,
    capabilities: ["compile"],
  },
};

/** A bridge connected through a window that records what is posted to it. */
const connect = () => {
  const bridgeWindow = {
    closed: false,
    close: vi.fn(),
    postMessage: vi.fn(),
  };
  vi.spyOn(window, "open").mockReturnValue(bridgeWindow as unknown as Window);
  const bridge = createZerothBridge(window);
  bridge.connect();
  const receive = (data: unknown) =>
    window.dispatchEvent(
      Object.assign(new Event("message"), {
        data,
        origin: zerothBridgeOrigin,
        source: bridgeWindow,
      }),
    );
  receive(hello);
  return { bridge, bridgeWindow, receive };
};

const compiled = {
  ok: true,
  kind: "compile",
  file: { name: "net.py", text: "net = None\n", issues: [] },
};

test("a request goes to the bridge window alone, and resolves with the response of its id", async () => {
  const { bridge, bridgeWindow, receive } = connect();

  const first = bridge.request({ kind: "compile", net: { places: [] } });
  const second = bridge.request({ kind: "compile", net: { places: [1] } });

  expect(bridgeWindow.postMessage).toHaveBeenCalledWith(
    {
      channel: "petrinaut-zeroth",
      type: "request",
      id: 1,
      request: { kind: "compile", net: { places: [] } },
    },
    zerothBridgeOrigin,
  );

  receive({
    channel: "petrinaut-zeroth",
    type: "response",
    id: 2,
    response: { ok: false, message: "No." },
  });
  receive({
    channel: "petrinaut-zeroth",
    type: "response",
    id: 1,
    response: compiled,
  });

  await expect(first).resolves.toEqual(compiled);
  await expect(second).resolves.toEqual({ ok: false, message: "No." });
  // A response says nothing about the connection.
  expect(bridge.connection.get().status).toBe("connected");
});

test("without a bridge window a request is refused at once", async () => {
  const bridge = createZerothBridge(window);

  await expect(bridge.request({ kind: "compile", net: {} })).resolves.toEqual({
    ok: false,
    message: "The Zeroth CLI is not connected.",
  });
});

test("a request without an answer is refused after a while, and one cut off by a disconnect at once", async () => {
  const { bridge } = connect();

  const slow = bridge.request({ kind: "compile", net: {} });
  await vi.advanceTimersByTimeAsync(10_000);
  await expect(slow).resolves.toEqual({
    ok: false,
    message: "The Zeroth CLI did not answer in time.",
  });

  const cut = bridge.request({ kind: "compile", net: {} });
  bridge.disconnect();
  await expect(cut).resolves.toEqual({
    ok: false,
    message: "The connection to the Zeroth CLI closed.",
  });
});

test("a net the browser cannot copy is refused, not thrown", async () => {
  const { bridge, bridgeWindow } = connect();
  bridgeWindow.postMessage.mockImplementation(() => {
    throw new DOMException("could not be cloned", "DataCloneError");
  });

  await expect(bridge.request({ kind: "compile", net: {} })).resolves.toEqual({
    ok: false,
    message: "The request could not be sent to the Zeroth CLI.",
  });
});
