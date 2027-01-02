import { definePetrinautPlugin, defineVisualizer } from "../../plugin";
import { settlePausedSteps } from "../plugin-visualizer";
import { compileAnimatedScene } from "./animated-scene-plugin/compile";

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
const animatedScene = defineVisualizer({
  [settlePausedSteps]: true,
  compile: compileAnimatedScene,
  mount: async (surface) => {
    // It brings the 3D library with it, which no page needs before a scene
    // is on screen.
    const { mountAnimatedScene } =
      await import("./animated-scene-plugin/picture");
    return mountAnimatedScene(surface);
  },
});

/**
 * Draws a net's visualizers as animated 3D scenes: an element with a `key`
 * moves from where it was to where it is when a transition fires.
 */
export const animatedScenePlugin = definePetrinautPlugin(
  {
    id: "hash.animated-scene",
    name: "3D scene",
    description:
      "Draw a 3D scene with shapes, models and labels. Give an element a key to animate it between states.",
    author: "HASH",
    visualizer: true,
  },
  { visualizer: animatedScene },
);
