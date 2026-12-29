/** How the person viewing them has 3D scenes drawn. No part of the net. */
export type SceneLook = {
  /** Warm, low sun in place of the soft studio light. */
  sunlight: boolean;
  /** Surface detail on models: fine brushed lines on bare metal. */
  realisticMaterials: boolean;
  /** A screen over a scene that opens, until its models are ready. */
  loadingScreen: boolean;
};
