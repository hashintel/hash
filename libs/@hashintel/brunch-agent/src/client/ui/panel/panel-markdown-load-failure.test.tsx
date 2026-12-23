/**
 * @vitest-environment jsdom
 */
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, beforeAll, expect, test, vi } from "vitest";

import {
  createJsonDocHandle,
  createPetrinaut,
  type SDCPN,
} from "@hashintel/petrinaut-core";

import { source } from "../../thread/testing/source";
import { createTestEditorApi } from "../testing/create-test-editor-api";
import { TestAssistantPanel } from "../testing/test-assistant-panel";
import { BrunchPanel } from "./panel";

import type { BrunchPanelSession } from "./petrinaut";

// The stand-in loads inside the factory, which runs before this file's imports.
vi.mock("@hashintel/petrinaut/ui/plugin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@hashintel/petrinaut/ui/plugin")>()),
  ...(await import("../testing/test-assistant-panel")).assistantPanelMocks,
}));

vi.mock("./temporary-editor-compat", () => ({
  useTemporaryEditRefusal: () => () => null,
}));

vi.mock("streamdown", () => {
  throw new Error("chunk failed to load");
});

// jsdom has no ResizeObserver, which the thread's viewport measures with.
beforeAll(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      public disconnect() {}
      public observe() {}
      public unobserve() {}
    },
  );
});

afterEach(cleanup);

const emptySDCPN: SDCPN = {
  places: [],
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
  components: [],
  componentInstances: [],
};

/** A session at rest with nothing to show: the panel only needs to mount. */
const noCalls: ReadonlySet<string> = new Set();
const noExperiments = {};

const idleSession = (): BrunchPanelSession => ({
  source: source({
    messages: [],
    isRunning: false,
    stopPending: false,
    mayStop: false,
    calls: {},
    outOfDate: false,
    notice: undefined,
  }),
  ownCalls: { subscribe: () => () => {}, getSnapshot: () => noCalls },
  experiments: {
    subscribe: () => () => {},
    getSnapshot: () => noExperiments,
    cancel: () => {},
  },
  send: () => Promise.resolve("not-admitted"),
  registerComposer: () => () => {},
});

test("the Markdown renderer starts loading when the panel first opens, not while it is closed, and its failure to load reaches the host's error tracker", async () => {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  const capture = vi.fn();
  const handle = createJsonDocHandle({
    id: "markdown-load-failure-test",
    initial: emptySDCPN,
  });
  const instance = createPetrinaut({ document: handle });
  const api = createTestEditorApi(instance, { capture });
  const session = idleSession();
  const panel = (isOpen: boolean) => (
    <TestAssistantPanel isOpen={isOpen}>
      <BrunchPanel
        config={{ conversationId: "markdown-load", session }}
        api={api}
      />
    </TestAssistantPanel>
  );

  const rendered = render(panel(false));
  // Long enough for a load started while closed to have failed.
  await new Promise((resolve) => setTimeout(resolve, 100));
  expect(capture).not.toHaveBeenCalled();

  rendered.rerender(panel(true));
  await waitFor(() => expect(capture).toHaveBeenCalled());
  expect(capture).toHaveBeenCalledOnce();
  expect(capture).toHaveBeenCalledWith(expect.any(Error), {
    source: "brunch.markdown-renderer",
    tags: { renderer: "streamdown" },
  });
  expect(consoleError).not.toHaveBeenCalled();

  consoleError.mockRestore();
  instance.dispose();
});
