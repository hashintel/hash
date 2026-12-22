import { sva } from "@hashintel/ds-helpers/css";

/**
 * The lines follow the flow editor's connections: a hairline that leaves a
 * small dot. Here each ends in an arrowhead, and all three parts are lighter
 * than the editor's. A highlighted line and its two ends are a little darker.
 * The colors are opaque, so that parts that meet or cross do not darken each
 * other.
 */
export const styles = sva({
  slots: ["root", "line", "port", "head"],
  base: {
    // Covers the two columns, and cuts off a line that leads out of view.
    root: {
      position: "absolute",
      inset: "0",
      width: "[100%]",
      height: "[100%]",
      overflow: "hidden",
      pointerEvents: "none",
    },
    line: {
      fill: "[none]",
      stroke: "neutral.s60",
      strokeWidth: "[1px]",
      transition: "[stroke 0.15s ease]",
      "&[data-highlighted]": { stroke: "neutral.s85" },
    },
    port: {
      fill: "neutral.s60",
      transition: "[fill 0.15s ease]",
      "&[data-highlighted]": { fill: "neutral.s85" },
    },
    head: {
      fill: "neutral.s60",
      transition: "[fill 0.15s ease]",
      "&[data-highlighted]": { fill: "neutral.s85" },
    },
  },
});
