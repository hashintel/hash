/** @vitest-environment jsdom */
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { definePetrinautPlugin } from "@hashintel/petrinaut/ui/plugin";
import { zerothBridgeOrigin, zerothBridgeUrl } from "@local/petrinaut-zeroth";

import { renderEditorWith } from "../_shared/testing/render-editor-with";
import { zerothPlugin } from "./plugin";

await vi.hoisted(async () => {
  const { installPetrinautDomShims } =
    await import("@hashintel/brunch-agent/testing/petrinaut-jsdom");
  installPetrinautDomShims();
});

afterEach(() => {
  // Closes the bridge window a test left open. The page's one bridge keeps a
  // failure from one test to the next, so no test reads the status it starts in.
  window.dispatchEvent(new Event("pagehide"));
  cleanup();
  localStorage.clear();
  vi.restoreAllMocks();
});

// The button renders inside the full editor, which takes over a second under
// CI load.
const slowRender = { timeout: 5_000 };

/** A window `window.open` hands back, standing in for the bridge window. */
const openBridgeWindow = () => {
  const bridgeWindow = {
    closed: false,
    close: vi.fn(),
    postMessage: vi.fn(),
  };
  const open = vi
    .spyOn(window, "open")
    .mockReturnValue(bridgeWindow as unknown as Window);
  return { bridgeWindow, open };
};

/** What the bridge window posts, as the page receives it. */
const post = (source: unknown, data: unknown, origin = zerothBridgeOrigin) =>
  window.dispatchEvent(
    Object.assign(new Event("message"), { data, origin, source }),
  );

const hello = {
  channel: "petrinaut-zeroth",
  type: "hello",
  hello: {
    service: "petrinaut-zeroth",
    version: "0.1.0",
    protocol: 1,
    capabilities: [],
  },
};

const showConnection = () =>
  localStorage.setItem(
    "petrinaut:plugin:website.zeroth",
    JSON.stringify({ showConnection: true }),
  );

/** A top-bar item that shows once the editor has rendered its plugins. */
const probePlugin = definePetrinautPlugin(
  {
    id: "test.probe",
    name: "Probe",
    topBarItems: { probe: { place: "top-bar-end" } },
  },
  { topBarItems: { probe: <span>plugins rendered</span> } },
);

/** The Zeroth button in the top bar, whatever status it shows. */
const findZerothButton = () =>
  screen.findByRole("button", { name: /^Zeroth: /u }, slowRender);

test("shows nothing until the connection is switched on in User settings", async () => {
  renderEditorWith([zerothPlugin, probePlugin]);

  await screen.findByText("plugins rendered", {}, slowRender);
  expect(screen.queryByRole("button", { name: /^Zeroth: /u })).toBeNull();
}, 15_000);

test("connects through the bridge window, and disconnects by closing it", async () => {
  showConnection();
  const { bridgeWindow, open } = openBridgeWindow();
  renderEditorWith([zerothPlugin]);

  fireEvent.click(await findZerothButton());

  expect(open.mock.calls[0]?.[0]).toBe(zerothBridgeUrl(window.location.origin));
  await screen.findByRole("button", { name: "Zeroth: Connecting" });

  // Only the bridge window, on the bridge's origin, is listened to.
  post(bridgeWindow, hello, "https://example.org");
  post({}, hello);
  expect(
    screen.queryByRole("button", { name: "Zeroth: Connected" }),
  ).toBeNull();

  post(bridgeWindow, hello);
  fireEvent.click(
    await screen.findByRole("button", { name: "Zeroth: Connected" }),
  );

  expect(bridgeWindow.close).toHaveBeenCalledOnce();
  await screen.findByRole("button", { name: "Zeroth: Not connected" });
}, 15_000);

test("once connected to a CLI that compiles, the open net goes to it through the bridge window", async () => {
  showConnection();
  const { bridgeWindow } = openBridgeWindow();
  renderEditorWith([zerothPlugin]);

  fireEvent.click(await findZerothButton());
  expect(bridgeWindow.postMessage).not.toHaveBeenCalled();
  post(bridgeWindow, {
    ...hello,
    hello: { ...hello.hello, capabilities: ["compile"] },
  });

  await waitFor(() => expect(bridgeWindow.postMessage).toHaveBeenCalledOnce());
  const [message, targetOrigin] = bridgeWindow.postMessage.mock.calls[0] as [
    unknown,
    string,
  ];
  expect(targetOrigin).toBe(zerothBridgeOrigin);
  expect(message).toMatchObject({
    channel: "petrinaut-zeroth",
    type: "request",
    request: { kind: "compile", net: { places: [], transitions: [] } },
  });
}, 15_000);

test("a window the user closes ends the connection", async () => {
  showConnection();
  const { bridgeWindow } = openBridgeWindow();
  renderEditorWith([zerothPlugin]);

  fireEvent.click(await findZerothButton());
  post(bridgeWindow, hello);
  await screen.findByRole("button", { name: "Zeroth: Connected" });

  bridgeWindow.closed = true;

  await waitFor(
    () =>
      expect(
        screen.queryByRole("button", { name: "Zeroth: Not connected" }),
      ).not.toBeNull(),
    { timeout: 3_000 },
  );
}, 15_000);

test("a window that never reports says to start the CLI", async () => {
  showConnection();
  const { bridgeWindow } = openBridgeWindow();
  renderEditorWith([zerothPlugin]);

  fireEvent.click(await findZerothButton());

  await screen.findByRole(
    "button",
    { name: "Zeroth: No answer" },
    { timeout: 6_000 },
  );
  expect(bridgeWindow.close).toHaveBeenCalledOnce();
}, 20_000);

test("a blocked window says so", async () => {
  showConnection();
  vi.spyOn(window, "open").mockReturnValue(null);
  renderEditorWith([zerothPlugin]);

  fireEvent.click(await findZerothButton());

  await screen.findByRole("button", { name: "Zeroth: Window blocked" });
}, 15_000);
