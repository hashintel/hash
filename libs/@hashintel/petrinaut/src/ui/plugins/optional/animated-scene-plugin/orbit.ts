/**
 * How far the viewer has moved from the view a scene's code declares.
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
  /** How far the point the viewer looks at has moved, in the scene's units. */
  pan: ViewOffset;
};

/**
 * From the middle of the picture to another point of it, in the scene's units
 * as they are at a zoom of 1.
 */
export type ViewOffset = readonly [x: number, y: number, z: number];

export const homeOrbit: Orbit = { yaw: 0, pitch: 0, zoom: 1, pan: [0, 0, 0] };

/** Whether the viewer sees the view the code declares: input that moves nothing leaves it. */
export const isHomeOrbit = ({ yaw, pitch, zoom, pan }: Orbit): boolean =>
  yaw === 0 && pitch === 0 && zoom === 1 && pan.every((moved) => moved === 0);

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

/** The orbit after what was drawn at `from` is moved to `to`. */
export const panOrbit = (
  orbit: Orbit,
  from: ViewOffset,
  to: ViewOffset,
): Orbit => ({
  ...orbit,
  pan: [
    orbit.pan[0] + (from[0] - to[0]) / orbit.zoom,
    orbit.pan[1] + (from[1] - to[1]) / orbit.zoom,
    orbit.pan[2] + (from[2] - to[2]) / orbit.zoom,
  ],
});

/** The orbit `factor` times closer, with what is drawn at `at` kept in place. */
export const zoomOrbit = (
  orbit: Orbit,
  factor: number,
  at: ViewOffset = [0, 0, 0],
): Orbit => {
  const zoom = clamp(orbit.zoom * factor, minZoom, maxZoom);
  const moved = 1 / orbit.zoom - 1 / zoom;
  return {
    ...orbit,
    zoom,
    pan: [
      orbit.pan[0] + at[0] * moved,
      orbit.pan[1] + at[1] * moved,
      orbit.pan[2] + at[2] * moved,
    ],
  };
};

/** The orbit after a turn of the wheel at `at`: away from the person moves closer. */
export const wheelOrbit = (
  orbit: Orbit,
  wheel: Pick<WheelEvent, "deltaY" | "deltaMode">,
  at?: ViewOffset,
): Orbit => {
  // A wheel that counts lines turns one about sixteen pixels' worth.
  const pixels = wheel.deltaY * (wheel.deltaMode === 1 ? 16 : 1);
  return zoomOrbit(orbit, Math.exp(-clamp(pixels, -200, 200) * 0.005), at);
};
