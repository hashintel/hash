import { useLayoutEffect, useState } from "react";

import { createReadableStore } from "@hashintel/petrinaut-core";

import { definePetrinautPlugin, defineVisualizer } from "../../plugin";
import { settlePausedSteps } from "../plugin-visualizer";
import { compileAnimatedScene } from "./animated-scene-plugin/compile";

import type { PluginHook } from "../../plugin";
import type { SceneLook } from "./animated-scene-plugin/scene-look";
import type { ReadableStore } from "@hashintel/petrinaut-core";

/**
 * A 3D scene whose elements move from one state of the net to the next.
 *
 * ```
 * language.ts            what the code may write: the elements, `move`, `enter`, `exit`
 * compile.ts             the code -> what to draw with, with the checks the language cannot make
 * read-scene-state.ts    one state of the net -> the nodes with a key, and the others
 * scene-motion.ts        states in a row -> where every keyed node is now
 * picture.ts             one canvas: the frames of the editor, the pointer, the models
 * renderer.ts            nodes -> pixels
 * ```
 */
const animatedScene = (look: ReadableStore<SceneLook>) =>
  defineVisualizer({
    [settlePausedSteps]: true,
    compile: compileAnimatedScene,
    mount: async (surface) => {
      // It brings the 3D library with it, which no page needs before a scene
      // is on screen.
      const { mountAnimatedScene } =
        await import("./animated-scene-plugin/picture");
      return mountAnimatedScene(surface, look);
    },
  });

const AnimatedScenePlugin = definePetrinautPlugin({
  id: "hash.animated-scene",
  name: "3D scene",
  description:
    "Draw a 3D scene with shapes, models and labels. Give an element a key to animate it between states.",
  author: "HASH",
  settings: {
    sunlight: {
      type: "boolean",
      default: false,
      label: "Sunlight",
      description:
        "Light 3D scenes with warm, low sun and longer shadows instead of soft studio light.",
    },
    brushedSteel: {
      type: "boolean",
      default: false,
      label: "Brushed steel",
      description: "Show fine brushed lines on the bare metal of 3D models.",
    },
    loadingScreen: {
      type: "boolean",
      default: false,
      label: "Loading screen",
      description:
        "Cover a 3D scene as it opens until its models are ready, instead of showing each one as it arrives.",
    },
  },
  commands: {
    toggleSunlight: {
      label: "Toggle sunlight in 3D scenes",
      keywords: ["light", "lighting", "shadows", "studio"],
    },
    toggleBrushedSteel: {
      label: "Toggle brushed steel in 3D scenes",
      keywords: ["metal", "material", "finish", "texture"],
    },
    toggleLoadingScreen: {
      label: "Toggle loading screen in 3D scenes",
      keywords: ["loader", "progress", "progressive", "models"],
    },
  },
  visualizer: true,
});

const useAnimatedScenePlugin: PluginHook<typeof AnimatedScenePlugin> = (
  api,
) => {
  const sunlight = api.settings.get("sunlight");
  const brushedSteel = api.settings.get("brushedSteel");
  const loadingScreen = api.settings.get("loadingScreen");
  // One visualizer for as long as the plugin runs: another one would start
  // every picture again and lose its camera.
  const [look] = useState(() =>
    createReadableStore<SceneLook>({
      sunlight,
      brushedSteel,
      loadingScreen,
    }),
  );
  const [visualizer] = useState(() => animatedScene(look));
  useLayoutEffect(
    () => look.set({ sunlight, brushedSteel, loadingScreen }),
    [look, sunlight, brushedSteel, loadingScreen],
  );

  return {
    commands: {
      toggleSunlight: {
        run: () => api.settings.set("sunlight", !api.settings.get("sunlight")),
      },
      toggleBrushedSteel: {
        run: () =>
          api.settings.set("brushedSteel", !api.settings.get("brushedSteel")),
      },
      toggleLoadingScreen: {
        run: () =>
          api.settings.set("loadingScreen", !api.settings.get("loadingScreen")),
      },
    },
    visualizer,
  };
};

/**
 * Draws a net's visualizers as animated 3D scenes: an element with a `key`
 * moves from where it was to where it is when a transition fires.
 */
export const animatedScenePlugin = AnimatedScenePlugin(useAnimatedScenePlugin);
