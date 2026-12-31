import { useLayoutEffect, useState } from "react";

import { createReadableStore } from "@hashintel/petrinaut-core";

import { definePetrinautPlugin, defineVisualizer } from "../../plugin";
import { settlePausedSteps } from "../plugin-visualizer";
import { compileAnimatedScene } from "./animated-scene-plugin/compile";
import { originalLight } from "./animated-scene-plugin/scene-light";

import type { PluginHook } from "../../plugin";
import type { SceneLight } from "./animated-scene-plugin/scene-light";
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
const animatedScene = (
  look: ReadableStore<SceneLook>,
  lighting: ReadableStore<SceneLight> & { set: (next: SceneLight) => void },
) =>
  defineVisualizer({
    [settlePausedSteps]: true,
    compile: compileAnimatedScene,
    mount: async (surface) => {
      // It brings the 3D library with it, which no page needs before a scene
      // is on screen.
      const { mountAnimatedScene } =
        await import("./animated-scene-plugin/picture");
      return mountAnimatedScene(surface, look, lighting);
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
        "Light 3D scenes with warm, low sun instead of soft studio light. In a hall, it shines in through the windows.",
    },
    realisticMaterials: {
      type: "boolean",
      default: false,
      label: "Realistic materials",
      description:
        "Give things in 3D scenes the surface of what they are made of, such as brushed steel, paint, rubber, timber or concrete. In a hall, the floor, metal, paint and glass reflect the room.",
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
    toggleRealisticMaterials: {
      label: "Toggle realistic materials in 3D scenes",
      keywords: ["metal", "brushed steel", "finish", "texture"],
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
  const realisticMaterials = api.settings.get("realisticMaterials");
  const loadingScreen = api.settings.get("loadingScreen");
  // One visualizer for as long as the plugin runs: another one would start
  // every picture again and lose its camera.
  const [look] = useState(() =>
    createReadableStore<SceneLook>({
      sunlight,
      realisticMaterials,
      loadingScreen,
    }),
  );
  // How the person turned the light, for every picture, while the editor is
  // open. Never saved: the next session starts from the look's own.
  const [lighting] = useState(() => createReadableStore(originalLight));
  const [visualizer] = useState(() => animatedScene(look, lighting));
  useLayoutEffect(
    () => look.set({ sunlight, realisticMaterials, loadingScreen }),
    [look, sunlight, realisticMaterials, loadingScreen],
  );

  return {
    commands: {
      toggleSunlight: {
        run: () => api.settings.set("sunlight", !api.settings.get("sunlight")),
      },
      toggleRealisticMaterials: {
        run: () =>
          api.settings.set(
            "realisticMaterials",
            !api.settings.get("realisticMaterials"),
          ),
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
