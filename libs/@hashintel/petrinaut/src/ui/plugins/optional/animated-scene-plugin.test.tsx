/** @vitest-environment jsdom */
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { renderPlugins } from "../plugins-test-harness";
import { useVisualizerPlugins } from "../visualizer-plugins";
import { animatedScenePlugin } from "./animated-scene-plugin";
import { animatedSceneTemplate } from "./animated-scene-plugin/language";

// A host passes the plugin as its page starts. Loading the 3D library is an
// error here, so nothing the plugin imports before its first canvas does it.
vi.mock("three", () => {
  throw new Error("The 3D library loaded with no canvas to draw on.");
});

afterEach(() => {
  cleanup();
  window.localStorage.clear();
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

  it("draws visualizers: the editor lists it under its name, with the code a new one starts with", () => {
    renderPlugins([animatedScenePlugin], <Listed />);

    expect(JSON.parse(screen.getByRole("status").textContent)).toEqual([
      {
        id: "hash.animated-scene",
        name: "Animated 3D scene",
        template: animatedSceneTemplate,
      },
    ]);
  });
});
