/**
 * Reads the code of an animated scene: lowers it in the scene's language,
 * then checks what the table of that language cannot say.
 */
import { readSceneModelsOfView } from "@hashintel/petrinaut-core";

import {
  animatedSceneLanguage,
  animatedSceneTag,
  motionAttributes,
} from "./language";

import type {
  PluginVisualizer,
  VisualizerDiagnostic,
} from "../../plugin-visualizer";
import type { SceneModels, ViewHir, ViewNode } from "@hashintel/petrinaut-core";

/** What a picture draws an animated scene with. */
export type AnimatedSceneProgram = {
  /** The code, lowered. Each state of the net is drawn by evaluating it. */
  readonly view: ViewHir;
  /** The file of each model the scene declares. */
  readonly models: SceneModels;
};

/**
 * A motion attribute on an element with no `key`. It reads and draws, and
 * nothing moves: the key is what makes an element the same thing in the next
 * state.
 */
const motionWithoutKey = (node: ViewNode): VisualizerDiagnostic[] => {
  switch (node.kind) {
    case "element":
      return [
        ...(node.key
          ? []
          : node.attributes
              .filter(({ name }) => motionAttributes.has(name))
              .map(({ name, nameSpan }): VisualizerDiagnostic => ({
                severity: "warning",
                message: `\`${name}\` does nothing without a \`key\`: the key is what makes \`<${node.tag}>\` the same thing in the next state.`,
                span: nameSpan,
              }))),
        ...node.children.flatMap(motionWithoutKey),
      ];
    case "cond":
      return [
        ...motionWithoutKey(node.thenBranch),
        ...motionWithoutKey(node.elseBranch),
      ];
    case "and":
    case "map":
    case "let":
      return motionWithoutKey(node.body);
    case "text":
    case "expr":
    case "empty":
      return [];
  }
};

export const compileAnimatedScene: PluginVisualizer<AnimatedSceneProgram>["compile"] =
  async (code, { net, lowerView }) => {
    const lowered = await lowerView(
      code,
      animatedSceneLanguage(net.transitions),
    );
    if (!lowered.ok) {
      return lowered;
    }
    // A model's file is read from the code, so that no value can name one.
    const { models, problems } = readSceneModelsOfView(
      lowered.view,
      animatedSceneTag,
    );
    if (problems.length > 0) {
      return { ok: false, diagnostics: problems };
    }
    return {
      ok: true,
      program: { view: lowered.view, models },
      diagnostics: motionWithoutKey(lowered.view.body),
    };
  };
