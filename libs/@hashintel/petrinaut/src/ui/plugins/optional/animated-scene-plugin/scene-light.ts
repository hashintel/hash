/**
 * How the person viewing a 3D scene has turned its light and air, on top of
 * the studio light or sunlight they chose. It takes effect only with
 * Realistic materials, is no part of the net, and lasts while the editor is open.
 */
export type SceneLight = {
  /** The preset the values came from, or `null` once one of them was moved. */
  preset: LightPresetName | null;
  /** How strong the key light is, as a share of what the look gives it. */
  strength: number;
  /** How strong the sky and the bounce are, as a share of the look's. */
  fill: number;
  /** From -1, cool, to 1, warm. The sky turns the other way, a little. */
  warmth: number;
  /** Degrees the key light turns about the vertical, from where the look puts it. */
  turn: number;
  /** Degrees the key light rises, or sinks when negative, from the look's height. */
  height: number;
  /** How much haze hangs in the air, from 0, none, to 1. */
  haze: number;
};

export type LightPresetName =
  | "Original"
  | "Bright"
  | "Soft"
  | "Warm"
  | "Cool"
  | "Hazy";

const preset = (
  name: LightPresetName,
  { strength = 1, fill = 1, warmth = 0, haze = 0 } = {},
): SceneLight => ({
  preset: name,
  strength,
  fill,
  warmth,
  turn: 0,
  height: 0,
  haze,
});

export const originalLight = preset("Original");

/**
 * None of them darkens the scene: each keeps at least the look's light from
 * all around, so that nothing in a machine falls into shadow it had not.
 */
export const lightPresets: readonly SceneLight[] = [
  originalLight,
  preset("Bright", { strength: 1.3, fill: 1.25 }),
  preset("Soft", { strength: 0.75, fill: 1.5 }),
  preset("Warm", { warmth: 0.5 }),
  preset("Cool", { strength: 0.9, fill: 1.15, warmth: -0.4 }),
  preset("Hazy", { strength: 0.9, fill: 1.2, haze: 0.5 }),
];

/** Whether `light` lights the scene exactly as the look does. Haze is the air's. */
export const isOriginalLight = ({
  strength,
  fill,
  warmth,
  turn,
  height,
}: SceneLight): boolean =>
  strength === 1 && fill === 1 && warmth === 0 && turn === 0 && height === 0;

/**
 * How far the key light can turn and rise. Sun through windows keeps to the
 * angles that still come in through them and land on the floor.
 */
export const lightLimits = {
  open: { turn: 180, lowest: 5, highest: 85 },
  windows: { turn: 30, lowest: 10, highest: 50 },
} as const;

/** What the light of a draw was turned from, for the controls to offer. */
export type LightBase = {
  limits: keyof typeof lightLimits;
  /** The height of the look's key light, in degrees above the horizon. */
  height: number;
};
