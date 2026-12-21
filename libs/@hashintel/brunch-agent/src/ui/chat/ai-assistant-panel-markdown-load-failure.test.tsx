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

import { AiAssistantPanel } from "./ai-assistant-panel";
import { createTestEditorApi } from "./testing/create-test-editor-api";
import { TestAssistantPanel } from "./testing/test-assistant-panel";

// The stand-in loads inside the factory, which runs before this file's imports.
vi.mock("@hashintel/petrinaut/ui/plugin", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@hashintel/petrinaut/ui/plugin")>()),
  ...(await import("./testing/test-assistant-panel")).assistantPanelMocks,
}));

vi.mock("../temporary-editor-compat", () => ({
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

test("a Markdown renderer that fails to load when the panel opens is reported to the host's error tracker", async () => {
  const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
  const capture = vi.fn();
  const handle = createJsonDocHandle({
    id: "markdown-load-failure-test",
    initial: emptySDCPN,
  });
  const instance = createPetrinaut({ document: handle });
  const api = createTestEditorApi(instance, { capture });

  render(
    <TestAssistantPanel>
      <AiAssistantPanel
        aiAssistant={{
          documentHandle: handle,
          transport: {
            reconnectToStream: () => Promise.resolve(null),
            sendMessages: vi.fn(),
          },
        }}
        api={api}
      />
    </TestAssistantPanel>,
  );

  await waitFor(() => expect(capture).toHaveBeenCalled());
  expect(capture).toHaveBeenCalledOnce();
  expect(capture).toHaveBeenCalledWith(expect.any(Error), {
    source: "ai-assistant.markdown-renderer",
    tags: { renderer: "streamdown" },
  });
  expect(consoleError).not.toHaveBeenCalled();

  consoleError.mockRestore();
  instance.dispose();
});
