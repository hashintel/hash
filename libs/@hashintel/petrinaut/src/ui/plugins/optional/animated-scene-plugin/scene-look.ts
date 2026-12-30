/** How the person viewing them has 3D scenes drawn. No part of the net. */
export type SceneLook = {
  /**
   * Warm, low sun in place of the soft studio light. In a hall with windows,
   * it comes in through them.
   */
  sunlight: boolean;
  /**
   * The surface of what each thing is made of, such as steel, paint, rubber or
   * concrete. In a hall with walls, most of them reflect the room.
   */
  realisticMaterials: boolean;
  /** A screen over a scene that opens, until its models are ready. */
  loadingScreen: boolean;
  /** Play slowed through the steps a camera limits with `maxSpeed`. */
  slowMotion: boolean;
};
