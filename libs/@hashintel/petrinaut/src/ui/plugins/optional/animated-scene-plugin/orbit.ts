/**
 * How far the viewer has turned a scene from the view its code declares.
 *
 * It belongs to the viewer: the code never reads it, and resetting it gives
 * back the declared view.
 */
export type Orbit = {
  /** Radians turned about the vertical axis. */
  yaw: number;
  /** Radians tilted towards the top. */
  pitch: number;
  /** How much closer the viewer stands: `2` is half the distance. */
  zoom: number;
};

export const homeOrbit: Orbit = { yaw: 0, pitch: 0, zoom: 1 };

const quarterTurn = Math.PI / 2;
const minZoom = 0.2;
const maxZoom = 20;
/** Radians turned per pixel dragged. */
const turnPerPixel = 0.008;

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

/**
 * The orbit after a drag of `x` by `y` pixels. The tilt stops a quarter turn
 * either way of the declared view.
 */
export const dragOrbit = (orbit: Orbit, x: number, y: number): Orbit => ({
  ...orbit,
  yaw: orbit.yaw + x * turnPerPixel,
  pitch: clamp(orbit.pitch + y * turnPerPixel, -quarterTurn, quarterTurn),
});

/** The orbit after a turn of the wheel: away from the person moves closer. */
export const wheelOrbit = (
  orbit: Orbit,
  wheel: Pick<WheelEvent, "deltaY" | "deltaMode">,
): Orbit => {
  // A wheel that counts lines turns one about sixteen pixels' worth.
  const pixels = wheel.deltaY * (wheel.deltaMode === 1 ? 16 : 1);
  const factor = Math.exp(-clamp(pixels, -200, 200) * 0.005);
  return { ...orbit, zoom: clamp(orbit.zoom * factor, minZoom, maxZoom) };
};
