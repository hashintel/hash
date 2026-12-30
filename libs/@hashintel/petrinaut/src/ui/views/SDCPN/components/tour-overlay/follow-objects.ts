import { clearanceOf, uncoveredArea } from "../../canvas-viewport";
import { boxAround, type CardPlace, placeCard } from "./place-card";

import type { CanvasInsets } from "../../../../shared/use-canvas-insets";
import type { Rect } from "@hashintel/petrinaut-core";

/** How much of the way to its place the card goes in a millisecond. */
const speed = 0.014;

const boxIn = (origin: DOMRect, element: Element): Rect => {
  const { x, y, width, height } = element.getBoundingClientRect();

  return { x: x - origin.x, y: y - origin.y, width, height };
};

/**
 * Keeps `card` beside the objects while the camera or a person moves them,
 * until the returned function is called. It writes the transform of the card
 * once per frame, so no component renders.
 */
export const followObjects = ({
  layer,
  card,
  objects,
  insets,
  animated,
}: {
  /** The element over the whole canvas, which the card keeps inside. */
  layer: HTMLElement;
  card: HTMLElement;
  /** The elements on the canvas that show the objects of the step. */
  objects: () => readonly Element[];
  insets: () => CanvasInsets;
  /** Whether the card glides to a new place; if not, it jumps. */
  animated: () => boolean;
}): (() => void) => {
  let frame = 0;
  let last = performance.now();
  let at: CardPlace | null = null;

  const draw = (now: number) => {
    const origin = layer.getBoundingClientRect();
    const place = placeCard(
      boxAround(objects().map((element) => boxIn(origin, element))),
      { width: card.offsetWidth, height: card.offsetHeight },
      uncoveredArea(origin, clearanceOf(insets())),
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
    last = now;
    frame = requestAnimationFrame(draw);
  };
  draw(last);

  return () => cancelAnimationFrame(frame);
};
