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
import {
  maxSceneCameraNameLength,
  maxSceneCameras,
  readSceneModels,
  type SceneModels,
} from "./scene";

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

/**
 * What is wrong with the cameras a root writes out: more than its menu holds,
 * or a name the menu cannot show. Cameras the code computes are counted again
 * as each state is drawn; their names are always written out.
 */
const cameraProblems = (node: ViewNode): VisualizerDiagnostic[] => {
  switch (node.kind) {
    case "element": {
      const cameras = node.attributes.find(({ name }) => name === "cameras");
      if (cameras?.value.kind !== "recordLit") {
        return [];
      }
      const { entries, span } = cameras.value;
      return [
        ...(entries.length > maxSceneCameras
          ? [
              {
                message: `A scene names at most ${maxSceneCameras} cameras, and this one names ${entries.length}.`,
                span,
              },
            ]
          : []),
        ...entries
          .filter(
            ({ key }) =>
              key.trim() === "" || key.length > maxSceneCameraNameLength,
          )
          .map(({ keySpan }) => ({
            message: `A camera's name is what its menu shows: give it 1 to ${maxSceneCameraNameLength} characters.`,
            span: keySpan,
          })),
      ];
    }
    case "cond":
      return [
        ...cameraProblems(node.thenBranch),
        ...cameraProblems(node.elseBranch),
      ];
    case "and":
    case "map":
    case "let":
      return cameraProblems(node.body);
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
    if (!lowered.ok && code.includes(legacySceneTag)) {
      const legacy = await lowerView(
        code,
        animatedSceneLanguage(net.transitions, legacySceneTag),
      );
      if (legacy.ok) {
        lowered = legacy;
      }
    }
    if (!lowered.ok) {
      return lowered;
    }
    const { view } = lowered;
    const { models, problems } = readSceneModels(view);
    const diagnostics = [...problems, ...cameraProblems(view.body)];
    return diagnostics.length > 0
      ? { ok: false, diagnostics }
      : {
          ok: true,
          compiled: { view, models },
          warnings: motionWithoutKey(view.body),
        };
  };
