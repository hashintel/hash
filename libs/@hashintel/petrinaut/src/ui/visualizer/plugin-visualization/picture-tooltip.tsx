import { useLayoutEffect, useRef } from "react";

import { css } from "@hashintel/ds-helpers/css";

import type { VisualizerTooltip } from "../../plugins/plugin-visualizer";
import type { VisualizerSize } from "../place-state-visualization/render-visualizer-hir";

const tooltipStyle = css({
  position: "absolute",
  // Its size must not depend on where it is, since its place depends on its size.
  width: "[max-content]",
  // It opens towards the middle, so half the picture is always there for it.
  maxWidth: "[min(300px, calc(50% - 12px))]",
  borderRadius: "md",
  paddingX: "2",
  paddingY: "1.5",
  textStyle: "sm",
  backgroundColor: "neutral.s120/94",
  color: "white",
  whiteSpace: "pre-line",
  overflowWrap: "anywhere",
  // It never comes between the pointer and the picture.
  pointerEvents: "none",
});

/** Drawn from the text's corner, and out of its box. */
const arrowStyle = css({
  position: "absolute",
  top: "[0]",
  left: "[0]",
  width: "[1px]",
  height: "[1px]",
  overflow: "visible",
  fill: "neutral.s120/94",
});

/** The room between the text and what it is beside, in pixels. */
const gap = 12;
/** Half the width of the arrow where it leaves the text, in pixels. */
const arrowHalf = 6;
/** The least room between a corner of the text and the arrow's middle. */
const arrowInset = 12;

/** Where the text goes, and the point its arrow reaches, if it has one. */
type Placement = {
  left: number;
  top: number;
  arrow?: { side: "top" | "bottom" | "left" | "right"; x: number; y: number };
};

/**
 * Where the text goes: centred above what it is about, or else below it, or
 * else to its side. Text above a thing reads as its name, where text at its
 * side can sit on a neighbour and read as the neighbour's. Without room for
 * any of them it goes beside the pointer, towards the middle of the picture,
 * and has no arrow, since it can lie over the thing.
 */
const placeText = (
  { x, y, around }: VisualizerTooltip,
  view: VisualizerSize,
  text: VisualizerSize,
): Placement => {
  if (around) {
    const fits = (start: number, length: number, room: number) =>
      start >= 0 && start + length <= room;
    /** The middle of the part of the thing that is in view. */
    const middle = {
      x: (Math.max(0, around.left) + Math.min(view.width, around.right)) / 2,
      y: (Math.max(0, around.top) + Math.min(view.height, around.bottom)) / 2,
    };
    const centred = (at: number, length: number, room: number) =>
      Math.max(0, Math.min(at - length / 2, room - length));

    const above = around.top - gap - text.height;
    const below = around.bottom + gap;
    const row = [above, below].find((start) =>
      fits(start, text.height, view.height),
    );
    if (row !== undefined) {
      return {
        left: centred(middle.x, text.width, view.width),
        top: row,
        arrow:
          row === above
            ? { side: "bottom", x: middle.x, y: around.top }
            : { side: "top", x: middle.x, y: around.bottom },
      };
    }
    const right = around.right + gap;
    const left = around.left - gap - text.width;
    const column = (
      around.left + around.right > view.width ? [left, right] : [right, left]
    ).find((start) => fits(start, text.width, view.width));
    if (column !== undefined) {
      return {
        left: column,
        top: centred(middle.y, text.height, view.height),
        arrow:
          column === left
            ? { side: "right", x: around.left, y: middle.y }
            : { side: "left", x: around.right, y: middle.y },
      };
    }
  }
  const top = y > view.height / 2 ? y - gap - text.height : y + gap;
  return {
    left: x > view.width / 2 ? x - gap - text.width : x + gap,
    top: Math.max(0, Math.min(top, view.height - text.height)),
  };
};

/**
 * The corners of the arrow, from the top left corner of the text. Its tip
 * stays on the thing when the text was moved to stay in view.
 */
const arrowPoints = (
  { left, top, arrow }: Placement,
  text: VisualizerSize,
): string => {
  if (!arrow) {
    return "";
  }
  const tip = { x: arrow.x - left, y: arrow.y - top };
  const along = (at: number, length: number) => {
    const inset = Math.min(arrowInset, length / 2);
    return Math.max(inset, Math.min(at, length - inset));
  };
  if (arrow.side === "top" || arrow.side === "bottom") {
    const x = along(tip.x, text.width);
    const y = arrow.side === "top" ? 0 : text.height;
    return `${x - arrowHalf},${y} ${x + arrowHalf},${y} ${tip.x},${tip.y}`;
  }
  const x = arrow.side === "left" ? 0 : text.width;
  const y = along(tip.y, text.height);
  return `${x},${y - arrowHalf} ${x},${y + arrowHalf} ${tip.x},${tip.y}`;
};

/** What a picture says about the thing under the pointer. */
export const PictureTooltip: React.FC<{
  tooltip: VisualizerTooltip;
  size: VisualizerSize;
}> = ({ tooltip, size }) => {
  const ref = useRef<HTMLDivElement>(null);
  const arrowRef = useRef<SVGPolygonElement>(null);
  useLayoutEffect(() => {
    const element = ref.current;
    if (element) {
      const text = {
        width: element.offsetWidth,
        height: element.offsetHeight,
      };
      const placement = placeText(tooltip, size, text);
      element.style.left = `${placement.left}px`;
      element.style.top = `${placement.top}px`;
      arrowRef.current?.setAttribute("points", arrowPoints(placement, text));
    }
  }, [tooltip, size]);
  return (
    <div ref={ref} role="tooltip" className={tooltipStyle}>
      {tooltip.text}
      <svg className={arrowStyle} aria-hidden>
        <polygon ref={arrowRef} />
      </svg>
    </div>
  );
};
