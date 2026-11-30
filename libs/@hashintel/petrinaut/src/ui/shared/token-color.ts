/**
 * Design system colors for code that cannot use a CSS variable: a canvas
 * context and uPlot both need a color the browser has already resolved.
 *
 * Values are read from the token root when asked for, so call this where the
 * color is used (while drawing, or while building chart options), never once
 * at module load.
 */

type ColorScale =
  | "neutral"
  | "red"
  | "orange"
  | "yellow"
  | "green"
  | "blue"
  | "purple"
  | "pink";

const tokenRootSelector = ".petrinaut-root";

/** Shown where no token root is mounted, as in a unit test. */
const missingTokenColor = "#808080";

/** Resolved values are reused for this long, so a redraw does few lookups. */
const cacheLifetimeMs = 250;

let cache = new Map<string, string>();
let cacheReadAt = 0;

const resolveTokenColor = (variable: string): string => {
  if (typeof document === "undefined") {
    return missingTokenColor;
  }
  const root = document.querySelector(tokenRootSelector);
  if (!root) {
    return missingTokenColor;
  }
  const probe = document.createElement("span");
  probe.style.display = "none";
  probe.style.color = `var(${variable})`;
  root.append(probe);
  const resolved = window.getComputedStyle(probe).color;
  probe.remove();
  return resolved === "" ? missingTokenColor : resolved;
};

/**
 * The current value of a color token, such as `tokenColor("blue", "s90")`,
 * as a color any canvas accepts. `alpha` below 1 makes it translucent.
 */
export const tokenColor = (
  scale: ColorScale,
  step: string,
  alpha = 1,
): string => {
  const now = Date.now();
  if (now - cacheReadAt > cacheLifetimeMs) {
    cache = new Map();
    cacheReadAt = now;
  }
  const variable = `--colors-${scale}-${step}`;
  let color = cache.get(variable);
  if (color === undefined) {
    color = resolveTokenColor(variable);
    cache.set(variable, color);
  }
  return alpha >= 1
    ? color
    : `color-mix(in srgb, ${color} ${Math.round(alpha * 100)}%, transparent)`;
};
