import { Color } from "three";

/**
 * What the tests of an animated scene share: a small net, the lowering the
 * language worker does, and a state of the net to draw.
 */
import { lowerVisualizerToHir } from "@hashintel/petrinaut-core/view-hir";

import { compileAnimatedScene } from "./compile";
import { animatedSceneLanguage } from "./language";

import type { VisualizerCompileContext } from "../../plugin-visualizer";
import type { AnimatedSceneProgram } from "./compile";
import type { ColorReader } from "./pose";
import type {
  HirNetVisualizerContext,
  ViewHir,
  ViewPlaces,
} from "@hashintel/petrinaut-core";

/** A dock of parts with an identity, which `Load` moves and `Ship` takes away. */
export const netContext: HirNetVisualizerContext = {
  surface: "visualizer",
  subject: "net",
  parameters: [],
  places: [
    {
      name: "Dock",
      elements: [
        { name: "id", type: "uuid" },
        { name: "weight", type: "real" },
      ],
    },
    {
      name: "Truck",
      elements: [
        { name: "id", type: "uuid" },
        { name: "weight", type: "real" },
      ],
    },
  ],
};

export const netTransitions = ["Load", "Ship"] as const;

export const compileContext: VisualizerCompileContext = {
  net: {
    places: netContext.places,
    parameters: netContext.parameters,
    transitions: netTransitions,
  },
  // Lowered here as the language worker lowers it.
  lowerView: (code, language) =>
    Promise.resolve(lowerVisualizerToHir(code, netContext, language)),
};

/** The view `code` lowers to. Throws what is wrong with it. */
export const lowerScene = (code: string): ViewHir => {
  const lowered = lowerVisualizerToHir(
    code,
    netContext,
    animatedSceneLanguage(netTransitions),
  );
  if (!lowered.ok) {
    throw new Error(
      lowered.diagnostics.map(({ message }) => message).join("; "),
    );
  }
  return lowered.view;
};

/** The program `code` compiles to. Throws what is wrong with it. */
export const compileScene = async (
  code: string,
): Promise<AnimatedSceneProgram> => {
  const compiled = await compileAnimatedScene(code, compileContext);
  if (!compiled.ok) {
    throw new Error(
      compiled.diagnostics.map(({ message }) => message).join("; "),
    );
  }
  return compiled.program;
};

/** The places of the net, each holding parts of these ids. */
export const placesOf = (held: {
  Dock?: readonly bigint[];
  Truck?: readonly bigint[];
}): ViewPlaces => {
  const place = (ids: readonly bigint[] = []) => ({
    count: ids.length,
    tokens: ids.map((id) => ({ id, weight: Number(id) })),
  });
  // Keyed by names a user chose, so built with no prototype.
  const places = Object.create(null) as Record<string, ViewPlaces[string]>;
  places.Dock = place(held.Dock);
  places.Truck = place(held.Truck);
  return places;
};

/** Reads `#rrggbb`, which is all a test writes. No canvas reads colours under jsdom. */
export const readHexColor: ColorReader = (css) => new Color(css);
