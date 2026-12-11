import { describe, expect, it } from "vitest";

import { duplicateType } from "./duplicate-type";

import type { Color } from "../types/sdcpn";

const order: Color = {
  id: "8d1f3c2a-4b5e-4f6a-9b7c-0d1e2f3a4b5c",
  name: "Order",
  description: "A customer order",
  iconSlug: "square",
  displayColor: "#3b82f6",
  elements: [
    {
      elementId: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
      name: "quantity",
      type: "integer",
    },
    {
      elementId: "2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e",
      name: "priority",
      type: "real",
    },
  ],
};

describe("duplicateType", () => {
  it("copies every field but the ids and the name", () => {
    const withoutIds = ({ id: _id, elements, ...rest }: Color) => ({
      ...rest,
      elements: elements.map(
        ({ elementId: _elementId, ...element }) => element,
      ),
    });

    const copy = duplicateType(order, new Set(["Order"]));

    expect(withoutIds(copy)).toEqual({ ...withoutIds(order), name: "Order2" });
  });

  it("gives the copy and each of its elements a new id", () => {
    const copy = duplicateType(order, new Set(["Order"]));

    expect(copy.id).not.toBe(order.id);
    const originalElementIds = new Set(
      order.elements.map((element) => element.elementId),
    );
    for (const element of copy.elements) {
      expect(originalElementIds.has(element.elementId)).toBe(false);
    }
    expect(
      new Set(copy.elements.map((element) => element.elementId)).size,
    ).toBe(copy.elements.length);
  });

  it("picks a name no other type holds", () => {
    expect(
      duplicateType(order, new Set(["Order", "Order2", "Order3"])).name,
    ).toBe("Order4");
    expect(
      duplicateType({ ...order, name: "Type 1" }, new Set(["Type 1"])).name,
    ).toBe("Type 2");
  });

  it("shares no object with the original", () => {
    const copy = duplicateType(order, new Set(["Order"]));

    expect(copy.elements).not.toBe(order.elements);
    copy.elements[0]!.name = "renamed";
    copy.elements.push({
      elementId: "3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f",
      name: "extra",
      type: "boolean",
    });

    expect(order.elements).toHaveLength(2);
    expect(order.elements[0]!.name).toBe("quantity");
  });

  it("copies a frozen type", () => {
    const frozen = Object.freeze({
      ...order,
      elements: Object.freeze(
        order.elements.map((element) => Object.freeze({ ...element })),
      ),
    }) as Color;

    const copy = duplicateType(frozen, new Set(["Order"]));
    copy.elements[0]!.name = "renamed";

    expect(copy.elements[0]!.name).toBe("renamed");
    expect(frozen.elements[0]!.name).toBe("quantity");
  });
});
