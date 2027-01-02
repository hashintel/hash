/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { use, useEffect, useState } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";

import {
  EditorContext,
  EditorModeContext,
  EditorPublishedContext,
} from "../../../react/state/editor-context";
import { definePetrinautPlugin } from "../../plugins/define-petrinaut-plugin";
import { renderPlugins } from "../../plugins/plugins-test-harness";
import { EditorView } from "./editor-view";

import type {
  EditorGlobalMode,
  EditViewMode,
} from "../../../react/navigation/navigation";

const lifecycle = vi.hoisted(() => ({
  mount: vi.fn(),
  cancelPendingRequest: vi.fn(),
}));

vi.mock("../../../react/editing/use-petrinaut-commands", () => ({
  usePetrinautCommands: () => ({ applyAutoLayout: vi.fn() }),
}));
vi.mock("../../shared/use-element-size", () => ({
  useElementSize: () => ({ width: 1200, height: 800 }),
}));
vi.mock("./panels/SimulateView/simulate-view", () => ({
  SimulateViewTabs: () => <nav aria-label="Simulation views" />,
  SimulateView: () => (
    <section aria-label="Experiments">Experiment results</section>
  ),
}));
vi.mock("../SDCPN/sdcpn-view", () => ({
  SDCPNView: () => {
    const [zoom, setZoom] = useState(1);
    return (
      <button type="button" onClick={() => setZoom(zoom + 1)}>
        Canvas zoom {zoom}
      </button>
    );
  },
}));
vi.mock("./panels/LeftSideBar/panel", () => ({ LeftSideBar: () => null }));
vi.mock("./panels/PropertiesPanel/panel", () => ({
  PropertiesPanel: () => null,
}));
vi.mock("./panels/BottomPanel/panel", () => ({ BottomPanel: () => null }));
vi.mock("./components/BottomBar/bottom-bar", () => ({ BottomBar: () => null }));
vi.mock("./components/TopBar/top-bar", () => ({ TopBar: () => null }));
vi.mock("./editor-view/empty-net-prompt/ai-cta-modal", () => ({
  AiCtaModal: ({ onSubmit }: { onSubmit: (message: string) => void }) => (
    <button type="button" onClick={() => onSubmit("Build an SIR model")}>
      Send empty-net prompt
    </button>
  ),
}));
vi.mock("./panels/SimulateView/simulation-creation-drawer", () => ({
  SimulationCreationDrawer: () => null,
}));
vi.mock("./use-editor-commands", () => ({
  EditorCommands: () => null,
}));

const PendingExperiment = () => {
  useEffect(() => {
    lifecycle.mount();
    return lifecycle.cancelPendingRequest;
  }, []);
  return <p>Pending experiment</p>;
};

const pendingPlugin = definePetrinautPlugin(
  { id: "test.pending", name: "Pending", assistant: true },
  { assistant: { content: <PendingExperiment /> } },
);

const onPrompt = vi.fn();

const promptPlugin = definePetrinautPlugin(
  { id: "test.prompt", name: "Prompt", assistant: true },
  { assistant: { content: <p>Plugin chat</p>, onPrompt } },
);

const silentPlugin = definePetrinautPlugin(
  { id: "test.silent", name: "Silent", assistant: true },
  { assistant: { content: <p>Plugin chat</p> } },
);

const EditorAtMode = ({
  mode,
  view = "canvas",
}: {
  mode: EditorGlobalMode;
  view?: EditViewMode;
}) => {
  const editor = use(EditorContext);
  return (
    // Nothing published and no mode given out, so a reader by part and a
    // reader of the mode follow the context below.
    <EditorPublishedContext value={null}>
      <EditorModeContext value={null}>
        <EditorContext.Provider
          value={{
            ...editor,
            globalMode: mode,
            editViewMode: view,
            isAiAssistantOpen: true,
          }}
        >
          <EditorView />
        </EditorContext.Provider>
      </EditorModeContext>
    </EditorPublishedContext>
  );
};

afterEach(cleanup);

describe("EditorView assistant lifecycle", () => {
  test("keeps the pending assistant mounted when opening experiment results and changing modes", () => {
    const { rerender, unmount } = renderPlugins(
      [pendingPlugin],
      <EditorAtMode mode="edit" />,
    );
    const assistant = () =>
      screen.getByRole("complementary", { name: "AI assistant" });
    const panel = assistant();
    expect(lifecycle.mount).toHaveBeenCalledTimes(1);

    rerender(undefined, <EditorAtMode mode="simulate" />);
    expect(screen.getByRole("region", { name: "Experiments" })).toBeTruthy();
    expect(assistant()).toBe(panel);

    rerender(undefined, <EditorAtMode mode="edit" view="definitions" />);
    expect(screen.getByRole("button", { name: /Canvas zoom/u })).toBeTruthy();
    expect(assistant()).toBe(panel);

    rerender(undefined, <EditorAtMode mode="edit" />);
    expect(assistant()).toBe(panel);
    expect(lifecycle.mount).toHaveBeenCalledTimes(1);
    expect(lifecycle.cancelPendingRequest).not.toHaveBeenCalled();

    unmount();
    expect(lifecycle.cancelPendingRequest).toHaveBeenCalledTimes(1);
  });
});

describe("EditorView empty-net prompt", () => {
  test("opens the panel and hands the message to the plugin assistant's onPrompt", () => {
    renderPlugins([promptPlugin], <EditorView />);

    fireEvent.click(
      screen.getByRole("button", { name: "Send empty-net prompt" }),
    );

    expect(onPrompt).toHaveBeenCalledWith("Build an SIR model");
    expect(
      screen.getByRole("complementary", { name: "AI assistant" }).textContent,
    ).toContain("Plugin chat");
  });

  test("hides the prompt while the plugin assistant has no onPrompt", () => {
    renderPlugins([silentPlugin], <EditorView />);

    expect(
      screen.queryByRole("button", { name: "Send empty-net prompt" }),
    ).toBeNull();
  });
});

describe("Edit workspace", () => {
  test("keeps the canvas, with its state, whichever list the sidebar shows", () => {
    const { rerender } = render(<EditorAtMode mode="edit" />);
    const canvas = screen.getByRole("button", { name: "Canvas zoom 1" });
    fireEvent.click(canvas);

    rerender(<EditorAtMode mode="edit" view="definitions" />);
    expect(screen.getByRole("button", { name: "Canvas zoom 2" })).toBe(canvas);

    rerender(<EditorAtMode mode="edit" />);
    expect(screen.getByRole("button", { name: "Canvas zoom 2" })).toBe(canvas);
  });

  test("has no canvas in Simulate mode", () => {
    render(<EditorAtMode mode="simulate" />);
    expect(screen.queryByRole("button", { name: /Canvas zoom/u })).toBeNull();
  });
});
