import { cleanup, fireEvent, render, screen } from "@testing-library/react";
/**
 * @vitest-environment jsdom
 */
import { use } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  arcRoutingSettingRanges,
  defaultArcRoutingSettings,
} from "@hashintel/petrinaut-core";

import { UserSettingsContext, useUserSettings } from "./user-settings-context";
import { UserSettingsProvider } from "./user-settings-provider";

afterEach(cleanup);

const storageKey = "petrinaut:user-settings";

// The provider persists every change, so a test's toggle would otherwise seed
// the next test's initial state. Guarded: some Node versions expose a global
// `localStorage` whose methods are missing.
beforeEach(() => {
  try {
    localStorage.removeItem(storageKey);
  } catch {
    // No storage to reset.
  }
});

const CompactNodesProbe = ({ name }: { name: string }) => {
  const { compactNodes, setCompactNodes } = use(UserSettingsContext);
  return (
    <button type="button" onClick={() => setCompactNodes(!compactNodes)}>
      {name}: {compactNodes ? "on" : "off"}
    </button>
  );
};

const onCompactNodesRender = vi.fn();

// Counted from inside: a `Profiler` around a reader misses a render that a
// context or a published value starts.
const CompactNodesBySelector = () => {
  "use no memo"; // The count below has to run on every render.
  onCompactNodesRender();
  const compactNodes = useUserSettings((settings) => settings.compactNodes);
  return <output aria-label="compact">{compactNodes ? "on" : "off"}</output>;
};

const MinimapToggle = () => {
  const { showMinimap, setShowMinimap } = use(UserSettingsContext);
  return (
    <button type="button" onClick={() => setShowMinimap(!showMinimap)}>
      minimap: {showMinimap ? "on" : "off"}
    </button>
  );
};

describe("UserSettingsProvider", () => {
  it("renders a reader of one setting when that setting changes, and not when another is saved", () => {
    render(
      <UserSettingsProvider>
        <CompactNodesBySelector />
        <CompactNodesProbe name="compact" />
        <MinimapToggle />
      </UserSettingsProvider>,
    );
    onCompactNodesRender.mockClear();

    fireEvent.click(screen.getByRole("button", { name: /minimap/ }));
    expect(screen.getByRole("button", { name: /minimap/ }).textContent).toBe(
      "minimap: off",
    );
    expect(onCompactNodesRender).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: /compact/ }));
    expect(screen.getByLabelText("compact").textContent).toBe("on");
    expect(onCompactNodesRender).toHaveBeenCalledOnce();
  });

  it.each([false, true])(
    "drops retired flags from saved settings (legacy value=%s)",
    (enabled) => {
      // An in-memory store: some Node versions expose a global `localStorage`
      // whose methods are missing, so the test owns the storage it inspects.
      const entries = new Map<string, string>([
        [
          storageKey,
          JSON.stringify({
            enableAdHocScenarios: true,
            enableNotebookView: enabled,
            brunchDemoMode: enabled,
            webGpuEnabled: enabled,
            enableParameterSweeps: enabled,
            enableInBrowserOptimization: enabled,
            computeBackend: "webgpu",
            showWalkthroughOnInit: enabled,
            enableAutomaticArcConnections: enabled,
            arcRendering: "smoothstep",
            keepPanelsMounted: enabled,
            enableExperimentalIconPack: enabled,
            showAnimations: false,
          }),
        ],
      ]);
      vi.stubGlobal("localStorage", {
        getItem: (key: string) => entries.get(key) ?? null,
        setItem: (key: string, value: string) => entries.set(key, value),
        removeItem: (key: string) => entries.delete(key),
      });

      try {
        render(<UserSettingsProvider />);

        const persisted = JSON.parse(entries.get(storageKey) ?? "{}") as Record<
          string,
          unknown
        >;
        for (const key of [
          "enableAdHocScenarios",
          "enableNotebookView",
          "brunchDemoMode",
          "webGpuEnabled",
          "enableParameterSweeps",
          "enableInBrowserOptimization",
          "computeBackend",
          "showWalkthroughOnInit",
          "enableAutomaticArcConnections",
          "arcRendering",
          "keepPanelsMounted",
          "enableExperimentalIconPack",
        ]) {
          expect(key in persisted).toBe(false);
        }
        expect(persisted.showAnimations).toBe(false);
      } finally {
        vi.unstubAllGlobals();
      }
    },
  );

  it("makes saved arc routing values whole: a missing one takes its default, and one out of range the nearest in range", () => {
    const entries = new Map<string, string>([
      [storageKey, JSON.stringify({ arcRouting: { spacing: 500, lean: 0.2 } })],
    ]);
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => entries.get(key) ?? null,
      setItem: (key: string, value: string) => entries.set(key, value),
      removeItem: (key: string) => entries.delete(key),
    });
    const Routing = () => (
      <output>
        {JSON.stringify(useUserSettings((settings) => settings.arcRouting))}
      </output>
    );

    try {
      render(
        <UserSettingsProvider>
          <Routing />
        </UserSettingsProvider>,
      );

      expect(JSON.parse(screen.getByRole("status").textContent)).toEqual({
        ...defaultArcRoutingSettings,
        spacing: arcRoutingSettingRanges.spacing.max,
        lean: 0.2,
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("records a plugin switched off once and forgets it when switched on", () => {
    const PluginSwitch = () => {
      const { disabledPluginIds, setPluginEnabled } = use(UserSettingsContext);

      return (
        <>
          <button
            type="button"
            onClick={() => setPluginEnabled("test.plugin", false)}
          >
            off
          </button>
          <button
            type="button"
            onClick={() => setPluginEnabled("test.plugin", true)}
          >
            on
          </button>
          <output>{disabledPluginIds.join(",")}</output>
        </>
      );
    };
    render(
      <UserSettingsProvider>
        <PluginSwitch />
      </UserSettingsProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "off" }));
    fireEvent.click(screen.getByRole("button", { name: "off" }));
    expect(screen.getByRole("status").textContent).toBe("test.plugin");
    expect(JSON.parse(localStorage.getItem(storageKey) ?? "{}")).toMatchObject({
      disabledPluginIds: ["test.plugin"],
    });

    fireEvent.click(screen.getByRole("button", { name: "on" }));
    expect(screen.getByRole("status").textContent).toBe("");
  });

  it("reuses an ancestor provider, so a host and the editor share one state", () => {
    // The host mounts the provider above the editor and reads the settings
    // in its own components; the editor's own provider must not fork them.
    render(
      <UserSettingsProvider>
        <CompactNodesProbe name="host" />
        <UserSettingsProvider>
          <CompactNodesProbe name="editor" />
        </UserSettingsProvider>
      </UserSettingsProvider>,
    );

    fireEvent.click(screen.getByRole("button", { name: "editor: off" }));
    expect(screen.getByRole("button", { name: "host: on" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "editor: on" })).toBeTruthy();
  });
});
