/**
 * How far the viewer has turned a scene from the view its code declares.
 *
 * It is the one thing a scene's viewport keeps, and it belongs to the
 * viewer, not to the picture: the code never reads it, and resetting it
 * gives back the declared view.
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

export const isHomeOrbit = (orbit: Orbit): boolean =>
  orbit.yaw === 0 && orbit.pitch === 0 && orbit.zoom === 1;

const quarterTurn = Math.PI / 2;
const minZoom = 0.2;
const maxZoom = 20;

const clamp = (value: number, min: number, max: number): number =>
  Math.min(max, Math.max(min, value));

/** Turns the view. The tilt stops a quarter turn either way of the declared one. */
export const turnOrbit = (orbit: Orbit, yaw: number, pitch: number): Orbit => ({
  ...orbit,
  yaw: orbit.yaw + yaw,
  pitch: clamp(orbit.pitch + pitch, -quarterTurn, quarterTurn),
});

export const zoomOrbit = (orbit: Orbit, factor: number): Orbit => ({
  ...orbit,
  zoom: clamp(orbit.zoom * factor, minZoom, maxZoom),
});

/** Radians turned per pixel dragged. */
const turnPerPixel = 0.008;

/** The orbit after a drag of `x` by `y` pixels. */
export const dragOrbit = (orbit: Orbit, x: number, y: number): Orbit =>
  turnOrbit(orbit, x * turnPerPixel, y * turnPerPixel);

/** The orbit after a turn of the wheel: away from the person moves closer. */
export const wheelOrbit = (
  orbit: Orbit,
  wheel: Pick<WheelEvent, "deltaY" | "deltaMode">,
): Orbit => {
  // A wheel that counts lines turns one about sixteen pixels' worth.
  const pixels = wheel.deltaY * (wheel.deltaMode === 1 ? 16 : 1);
  return zoomOrbit(orbit, Math.exp(-clamp(pixels, -200, 200) * 0.005));
};
