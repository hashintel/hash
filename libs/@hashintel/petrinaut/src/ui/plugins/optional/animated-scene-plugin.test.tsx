/** @vitest-environment jsdom */
import { act, cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { createCommandRegistry } from "@hashintel/petrinaut-core";

import { CommandRegistryProvider } from "../../../react/commands/command-registry-provider";
import { renderPlugins } from "../plugins-test-harness";
import {
  useVisualizerPlugin,
  useVisualizerPlugins,
} from "../visualizer-plugins";
import { animatedScenePlugin } from "./animated-scene-plugin";

import type { PluginVisualizer, VisualizerSurface } from "../plugin-visualizer";
import type { SceneLook } from "./animated-scene-plugin/scene-look";
import type { ReadableStore } from "@hashintel/petrinaut-core";

// A host passes the plugin as its page starts. Loading the 3D library is an
// error here, so nothing the plugin imports before its first canvas does it.
vi.mock("three", () => {
  throw new Error("The 3D library loaded with no canvas to draw on.");
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  vi.doUnmock("./animated-scene-plugin/picture");
});

/** The plugins a new visualizer can be given to, as the editor lists them. */
const Listed = () => <output>{JSON.stringify(useVisualizerPlugins())}</output>;

describe("animatedScenePlugin", () => {
  it("keeps the id `hash.animated-scene`", () => {
    expect(animatedScenePlugin.manifest.id).toBe("hash.animated-scene");
  });

  it("leaves the 3D library to the picture it loads with a canvas", async () => {
    // The plugin is imported, above, and the library is not.
    await expect(import("three")).rejects.toThrow();
  });

  it("draws visualizers: the editor lists it under its name", () => {
    renderPlugins([animatedScenePlugin], <Listed />);

    expect(JSON.parse(screen.getByRole("status").textContent)).toEqual([
      { id: "hash.animated-scene", name: "3D scene" },
    ]);
  });

  it("switches each setting, stores it, and keeps the pictures on screen", async () => {
    const mountAnimatedScene =
      vi.fn<(surface: unknown, look: ReadableStore<SceneLook>) => void>();
    // Mocked for this test only: the others must see what the plugin loads.
    vi.doMock("./animated-scene-plugin/picture", () => ({
      mountAnimatedScene,
    }));
    const registry = createCommandRegistry();
    const seen = new Set<PluginVisualizer>();
    const Visualizer = () => {
      const plugin = useVisualizerPlugin("hash.animated-scene");
      if (plugin.status === "running") {
        seen.add(plugin.visualizer);
      }
      return null;
    };
    renderPlugins([animatedScenePlugin], <Visualizer />, {
      Around: ({ children }) => (
        <CommandRegistryProvider registry={registry}>
          {children}
        </CommandRegistryProvider>
      ),
    });

    const [visualizer] = seen;
    await visualizer?.mount({} as VisualizerSurface);
    const look = mountAnimatedScene.mock.lastCall?.[1];
    expect(look?.get()).toEqual({
      sunlight: false,
      realisticMaterials: false,
      loadingScreen: false,
      slowMotion: true,
    });

    act(() => {
      registry.execute("hash.animated-scene.toggleSunlight");
    });
    act(() => {
      registry.execute("hash.animated-scene.toggleRealisticMaterials");
    });
    act(() => {
      registry.execute("hash.animated-scene.toggleLoadingScreen");
    });

    act(() => {
      registry.execute("hash.animated-scene.toggleSlowMotion");
    });

    // The picture on screen is told.
    const switched = {
      sunlight: true,
      realisticMaterials: true,
      loadingScreen: true,
      slowMotion: false,
    };
    expect(look?.get()).toEqual(switched);

    expect(
      JSON.parse(
        localStorage.getItem("petrinaut:plugin:hash.animated-scene") ?? "",
      ),
    ).toEqual(switched);
    // Another visualizer would mount every picture again.
    expect(seen.size).toBe(1);
  });
});
