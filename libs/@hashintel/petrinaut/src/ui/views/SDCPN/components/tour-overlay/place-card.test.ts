import { describe, expect, it } from "vitest";

import { boxAround, placeCard } from "./place-card";

import type { Rect } from "@hashintel/petrinaut-core";

const area = { left: 300, top: 0, right: 1200, bottom: 700 };
const card = { width: 280, height: 140 };
const box = (x: number, y: number, width = 100, height = 60): Rect => ({
  x,
  y,
  width,
  height,
});

const overlaps = (a: Rect, b: Rect) =>
  a.x < b.x + b.width &&
  b.x < a.x + a.width &&
  a.y < b.y + b.height &&
  b.y < a.y + a.height;

describe("placeCard", () => {
  it("stands beside the objects, inside the area and never over them", () => {
    for (let left = 300; left <= 1100; left += 40) {
      for (let top = 0; top <= 640; top += 40) {
        const target = box(left, top);
        const { side, x, y } = placeCard(target, card, area);

        expect(side).not.toBe("docked");
        expect(overlaps(target, { x, y, ...card })).toBe(false);
        expect(x).toBeGreaterThanOrEqual(area.left);
        expect(x + card.width).toBeLessThanOrEqual(area.right);
        expect(y).toBeGreaterThanOrEqual(area.top);
        expect(y + card.height).toBeLessThanOrEqual(area.bottom);
      }
    }
  });

  it("keeps its side while there is room on it", () => {
    expect(placeCard(box(700, 300), card, area, "left").side).toBe("left");
    expect(placeCard(box(320, 300), card, area, "left").side).toBe("below");
  });

  it("is docked at the bottom with no objects, or no room beside them", () => {
    const docked = { side: "docked", x: 610, y: 560 };

    expect(placeCard(null, card, area)).toEqual(docked);
    expect(placeCard(box(300, 0, 900, 700), card, area)).toEqual(docked);
  });

  it("keeps the top of a card taller than the area inside it", () => {
    const low = { ...area, top: 500 };
    const tall = { width: 280, height: 320 };

    expect(placeCard(null, tall, low).y).toBe(500);
    expect(placeCard(box(700, 520), tall, low).y).toBe(500);
  });
});

describe("boxAround", () => {
  it("holds every box, and is nothing around none", () => {
    expect(boxAround([box(10, 20), box(200, 5)])).toEqual(box(10, 5, 290, 75));
    expect(boxAround([])).toBeNull();
  });
});
