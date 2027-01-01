import { centerOf, createGuide } from "./guide";
import { boxAround, type CardPlace, placeCard } from "./place-card";

import type { RunningTour } from "../../../../tour/tour-player";
import type { ScreenArea } from "../../canvas-viewport";
import type { Rect } from "@hashintel/petrinaut-core";

/** How much of the way to its place the card goes in a millisecond. */
const speed = 0.014;

/** The least height of the card, in pixels: its two rows, and a line of text. */
const minCardHeight = 110;

const boxIn = (origin: DOMRect, element: Element): Rect => {
  const { x, y, width, height } = element.getBoundingClientRect();

  return { x: x - origin.x, y: y - origin.y, width, height };
};

/**
 * Keeps the card beside the objects and the guide on them while the camera or
 * a person moves them, until the returned function is called. The card is no
 * higher than the area it keeps inside. It writes to the elements once per
 * frame, so no component renders.
 */
export const followObjects = ({
  layer,
  card,
  dot,
  line,
  shown,
  objects,
  clearArea,
  animated,
}: {
  /** The element over the whole canvas. */
  layer: HTMLElement;
  card: HTMLElement;
  dot: HTMLElement;
  line: SVGPathElement;
  /** The step that shows, and the tour it is of. */
  shown: () => RunningTour;
  /** The elements on the canvas that show the objects of the step. */
  objects: () => readonly Element[];
  /** The part of the canvas the card keeps inside, given the box of the layer. */
  clearArea: (canvas: Rect) => ScreenArea;
  /** Whether the card and the dot glide to a new place; if not, they jump. */
  animated: () => boolean;
}): (() => void) => {
  let frame = 0;
  let last = performance.now();
  let at: CardPlace | null = null;
  const drawGuide = createGuide({ dot, line });

  const draw = (now: number) => {
    const origin = layer.getBoundingClientRect();
    const area = clearArea(origin);
    card.style.setProperty(
      "max-height",
      `${Math.max(minCardHeight, area.bottom - area.top)}px`,
    );
    const boxes = objects().map((element) => boxIn(origin, element));
    const size = { width: card.offsetWidth, height: card.offsetHeight };
    const place = placeCard(
      boxAround(boxes),
      size,
      area,
      at?.side,
    );
    const from = at ?? place;
    const share = animated() ? 1 - Math.exp(-speed * (now - last)) : 1;
    at = {
      side: place.side,
      x: from.x + (place.x - from.x) * share,
      y: from.y + (place.y - from.y) * share,
    };
    // The card may stand in another box than the layer, over the windows.
    const { x, y } = card.parentElement?.getBoundingClientRect() ?? origin;
    card.style.setProperty(
      "transform",
      `translate(${at.x + origin.x - x}px, ${at.y + origin.y - y}px)`,
    );
    drawGuide({
      shown: shown(),
      boxes,
      card: centerOf({ ...at, ...size }),
      animated: animated(),
      now,
    });
    last = now;
    frame = requestAnimationFrame(draw);
  };
  draw(last);

  return () => cancelAnimationFrame(frame);
};
