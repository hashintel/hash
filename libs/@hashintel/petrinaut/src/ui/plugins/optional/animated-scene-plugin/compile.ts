/**
 * Reads the code of an animated scene: lowers it in the scene's language,
 * then checks what the table of that language cannot say.
 */
import {
  animatedSceneLanguage,
  animatedSceneTag,
  legacySceneTag,
  motionAttributes,
} from "./language";
import { readSceneModels, type SceneModels } from "./scene";

import type {
  PluginVisualizer,
  VisualizerDiagnostic,
} from "../../plugin-visualizer";
import type { ViewHir, ViewNode } from "@hashintel/petrinaut-core";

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
              .map(({ name, nameSpan }) => ({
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
    if (code.trim() === "") {
      // What a new visualizer holds.
      return {
        ok: false,
        diagnostics: [
          {
            message: `Return a scene to draw, as in \`return <${animatedSceneTag}><box color="#2563eb" /></${animatedSceneTag}>;\`.`,
          },
        ],
      };
    }
    let lowered = await lowerView(code, animatedSceneLanguage(net.transitions));
    // Read saved scenes in their original language so source spans and labels stay intact.
    if (
      !lowered.ok &&
      lowered.diagnostics.some(
        ({ code: reason, span }) =>
          reason === "hir:unknown-element" &&
          code.slice(span.start, span.start + span.length) === legacySceneTag,
      )
    ) {
      lowered = await lowerView(
        code,
        animatedSceneLanguage(net.transitions, legacySceneTag),
      );
    }
    if (!lowered.ok) {
      return lowered;
    }
    const { view } = lowered;
    const { models, problems } = readSceneModels(view);
    return problems.length > 0
      ? { ok: false, diagnostics: problems }
      : {
          ok: true,
          compiled: { view, models },
          warnings: motionWithoutKey(view.body),
        };
  };
