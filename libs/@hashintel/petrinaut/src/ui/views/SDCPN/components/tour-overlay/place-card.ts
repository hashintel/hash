import type { ScreenArea } from "../../canvas-viewport";
import type { Rect, Size } from "@hashintel/petrinaut-core";

type CardSide = "below" | "above" | "right" | "left" | "docked";

export interface CardPlace {
  readonly side: CardSide;
  readonly x: number;
  readonly y: number;
}

/** Between the card and the objects. */
const gap = 28;

/** The one box around several, or `null` around none. */
export const boxAround = (boxes: readonly Rect[]): Rect | null => {
  if (boxes.length === 0) {
    return null;
  }
  const x = Math.min(...boxes.map((box) => box.x));
  const y = Math.min(...boxes.map((box) => box.y));

  return {
    x,
    y,
    width: Math.max(...boxes.map((box) => box.x + box.width)) - x,
    height: Math.max(...boxes.map((box) => box.y + box.height)) - y,
  };
};

const clamp = (value: number, min: number, max: number) =>
  Math.max(min, Math.min(value, max));

/**
 * The side of `target` with room for the card inside `area`. It tries
 * `current` first, so that a card beside a moving object keeps its side, then
 * below and above, because a net mostly runs from left to right. With no room
 * on any side, or no target, the card is docked at the bottom of the area.
 */
export const placeCard = (
  target: Rect | null,
  card: Size,
  area: ScreenArea,
  current?: CardSide,
): CardPlace => {
  const right = area.right - card.width;
  const bottom = area.bottom - card.height;
  const docked: CardPlace = {
    side: "docked",
    x: (area.left + right) / 2,
    // A card taller than the area keeps its top, where its close button is.
    y: Math.max(area.top, bottom),
  };
  if (!target) {
    return docked;
  }

  const alongX = clamp(
    target.x + (target.width - card.width) / 2,
    area.left,
    right,
  );
  const alongY = clamp(
    target.y + (target.height - card.height) / 2,
    area.top,
    bottom,
  );
  const places: readonly CardPlace[] = [
    { side: "below", x: alongX, y: target.y + target.height + gap },
    { side: "above", x: alongX, y: target.y - gap - card.height },
    { side: "right", x: target.x + target.width + gap, y: alongY },
    { side: "left", x: target.x - gap - card.width, y: alongY },
  ];
  const fitting = places.filter(
    ({ x, y }) => x >= area.left && x <= right && y >= area.top && y <= bottom,
  );

  return fitting.find(({ side }) => side === current) ?? fitting[0] ?? docked;
};
