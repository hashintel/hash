import { describe, expect, it } from "vitest";

import { getOutlineAttachment, type OutlineNode, sameEnd } from "./outline";

const circle: OutlineNode = {
  position: { x: 40, y: 60 },
  width: 100,
  height: 100,
  cornerRadius: 50,
};

describe("outline attachments", () => {
  it.each([0, 30, 45, 90, 135, 180, 225, 270, 315])(
    "intersects a circle at %s degrees with an outward unit normal",
    (degrees) => {
      const angle = (degrees * Math.PI) / 180;
      const direction = { x: Math.cos(angle), y: Math.sin(angle) };
      const { point, normal } = getOutlineAttachment(circle, direction);
      expect(point.x).toBeCloseTo(circle.position.x + 50 * direction.x);
      expect(point.y).toBeCloseTo(circle.position.y + 50 * direction.y);
      expect(normal.x).toBeCloseTo(direction.x);
      expect(normal.y).toBeCloseTo(direction.y);
    },
  );

  it("uses the top of a wide capsule and the curve at its end", () => {
    const capsule = { ...circle, width: 200, height: 40, cornerRadius: 20 };
    const top = getOutlineAttachment(capsule, { x: 1, y: -1 });
    expect(top.point).toEqual({ x: 60, y: 40 });
    expect(top.normal).toEqual({ x: 0, y: -1 });

    const end = getOutlineAttachment(capsule, { x: 10, y: 1 });
    expect(Math.hypot(end.point.x - 120, end.point.y - 60)).toBeCloseTo(20);
    expect(Math.hypot(end.normal.x, end.normal.y)).toBeCloseTo(1);
    expect(end.normal.x).toBeGreaterThan(0);
    expect(end.normal.y).toBeGreaterThan(0);
  });

  it("clips a diagonal to a rounded corner rather than its bounding box", () => {
    const rounded = { ...circle, cornerRadius: 12 };
    const { point, normal } = getOutlineAttachment(rounded, { x: 1, y: 1 });
    expect(point.x).toBeCloseTo(40 + 38 + 12 / Math.sqrt(2));
    expect(point.y).toBeCloseTo(60 + 38 + 12 / Math.sqrt(2));
    expect(normal.x).toBeCloseTo(1 / Math.sqrt(2));
    expect(normal.y).toBeCloseTo(1 / Math.sqrt(2));
  });

  it("keeps rectangular transitions on their boundary", () => {
    const rectangle = { ...circle, width: 160, height: 40, cornerRadius: 0 };
    expect(getOutlineAttachment(rectangle, { x: -1, y: 0 })).toEqual({
      point: { x: -40, y: 60 },
      normal: { x: -1, y: 0 },
    });
    expect(getOutlineAttachment(rectangle, { x: 1, y: 1 })).toEqual({
      point: { x: 60, y: 80 },
      normal: { x: 0, y: 1 },
    });
  });
});

describe("whether two ends are the same", () => {
  const pin = { point: { x: 1, y: 2 }, normal: { x: 1, y: 0 } };

  it("holds for one outline, and not for two equal ones", () => {
    expect(sameEnd(circle, circle)).toBe(true);
    expect(sameEnd(circle, { ...circle })).toBe(false);
  });

  it("holds for two points with the same normal", () => {
    expect(
      sameEnd(pin, { point: { x: 1, y: 2 }, normal: { x: 1, y: 0 } }),
    ).toBe(true);
    expect(sameEnd(pin, { ...pin, normal: { x: 0, y: 1 } })).toBe(false);
    expect(sameEnd(pin, circle)).toBe(false);
  });
});
