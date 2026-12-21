import { definePetrinautPlugin } from "../../plugin";
import { compileAnimatedScene } from "./animated-scene-plugin/compile";
import { animatedSceneTemplate } from "./animated-scene-plugin/language";
import { lazyPicture } from "./animated-scene-plugin/lazy-picture";

import type { PluginVisualizer } from "../../plugin";
import type { AnimatedSceneProgram } from "./animated-scene-plugin/compile";

/**
 * A 3D scene whose elements move from one state of the net to the next.
 *
 * ```
 * language.ts            what the code may write: the elements, `move`, `enter`, `exit`
 * compile.ts             code -> program, with the checks the language's table cannot make
 * read-scene-state.ts    program + one state of the net -> the nodes with a key, and the others
 * scene-motion.ts        states in a row -> where every keyed node is now
 * pose.ts                the numbers of a node that can go from one value to another
 * picture.ts             the canvas: animation frames, the pointer, the models
 * renderer.ts            one frame of the scene, drawn on the canvas with the plugin's own lights
 * lazy-picture.ts        loads picture.ts, and the 3D library, with the first canvas
 * ```
 */
const animatedScene: PluginVisualizer<AnimatedSceneProgram> = {
  template: animatedSceneTemplate,
  compile: compileAnimatedScene,
  mount: (surface) =>
    lazyPicture(surface, async () => {
      const { mountAnimatedScene } =
        await import("./animated-scene-plugin/picture");
      return mountAnimatedScene;
    }),
};

/**
 * Draws a net's visualizers as animated 3D scenes: an element with a `key`
 * moves from where it was to where it is when a transition fires.
 */
export const animatedScenePlugin = definePetrinautPlugin(
  {
    id: "hash.animated-scene",
    name: "Animated 3D scene",
    description:
      "Draws a net's visualizers as 3D scenes whose elements move when a transition fires: a token drawn with a key travels from place to place.",
    author: "HASH",
    visualizer: true,
  },
  { visualizer: animatedScene },
);
