import { useSyncExternalStore } from "react";

/**
 * Design system colors for code that cannot use a CSS variable: a canvas
 * context and uPlot both need a color the browser has already resolved.
 *
 * Values are read from the token root when asked for, so call this where the
 * color is used (while drawing, or while building chart options), never once
 * at module load.
 */

export type ColorScale =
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

/**
 * A color token as a CSS reference, such as `var(--colors-blue-s90)`. Use it
 * for a color that is stored and shown later, so it follows the token.
 */
export const tokenVar = (scale: ColorScale, step: string): string =>
  `var(--colors-${scale}-${step})`;

/**
 * Any CSS color, token references included, as a color a canvas accepts.
 */
export const resolveColor = (value: string): string => {
  if (!value.includes("var(") || typeof document === "undefined") {
    return value;
  }
  const root = document.querySelector(tokenRootSelector);
  if (!root) {
    return missingTokenColor;
  }
  const probe = document.createElement("span");
  probe.style.display = "none";
  probe.style.color = value;
  root.append(probe);
  const resolved = window.getComputedStyle(probe).color;
  probe.remove();
  return resolved === "" ? missingTokenColor : resolved;
};

/** The current value of a color token as 8-bit red, green and blue. */
export const tokenRgb = (
  scale: ColorScale,
  step: string,
): [red: number, green: number, blue: number] => {
  const context =
    typeof document === "undefined"
      ? null
      : document.createElement("canvas").getContext("2d");
  if (!context) {
    return [128, 128, 128];
  }
  context.fillStyle = tokenColor(scale, step);
  context.fillRect(0, 0, 1, 1);
  const [red = 128, green = 128, blue = 128] = context.getImageData(
    0,
    0,
    1,
    1,
  ).data;
  return [red, green, blue];
};

/**
 * Counts the times the page's stylesheets have changed, which is when token
 * values may have changed. A chart that reads token colors while it is built
 * lists this among the things that rebuild it.
 */
let colorEpoch = 0;
const epochListeners = new Set<() => void>();
let stylesheetObserver: MutationObserver | null = null;
let pendingBump: number | null = null;

const subscribeToColorEpoch = (listener: () => void): (() => void) => {
  epochListeners.add(listener);
  if (!stylesheetObserver && typeof MutationObserver !== "undefined") {
    stylesheetObserver = new MutationObserver(() => {
      if (pendingBump !== null) {
        window.clearTimeout(pendingBump);
      }
      pendingBump = window.setTimeout(() => {
        pendingBump = null;
        cache = new Map();
        colorEpoch += 1;
        for (const notify of epochListeners) {
          notify();
        }
      }, 150);
    });
    stylesheetObserver.observe(document.head, {
      childList: true,
      subtree: true,
      characterData: true,
    });
  }
  return () => {
    epochListeners.delete(listener);
    if (epochListeners.size === 0) {
      stylesheetObserver?.disconnect();
      stylesheetObserver = null;
    }
  };
};

export const useTokenColorEpoch = (): number =>
  useSyncExternalStore(
    subscribeToColorEpoch,
    () => colorEpoch,
    () => 0,
  );
