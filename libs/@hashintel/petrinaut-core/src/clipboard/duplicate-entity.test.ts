import { describe, expect, it } from "vitest";

import {
  ENTITY_NAME_MAX_LENGTH,
  isEntityName,
} from "../validation/entity-name";
import {
  duplicateDifferentialEquation,
  duplicateParameter,
  duplicateType,
} from "./duplicate-entity";

import type { Color, DifferentialEquation, Parameter } from "../types/sdcpn";

const order: Color = {
  id: "8d1f3c2a-4b5e-4f6a-9b7c-0d1e2f3a4b5c",
  name: "Order",
  description: "A customer order",
  iconSlug: "square",
  displayColor: "#3b82f6",
  elements: [
    {
      id: "1a2b3c4d-5e6f-4a7b-8c9d-0e1f2a3b4c5d",
      name: "quantity",
      type: "integer",
    },
    {
      id: "2b3c4d5e-6f7a-4b8c-9d0e-1f2a3b4c5d6e",
      name: "priority",
      type: "real",
    },
  ],
};

describe("duplicateType", () => {
  it("copies every field but the ids and the name", () => {
    const withoutIds = ({ id: _id, elements, ...rest }: Color) => ({
      ...rest,
      elements: elements.map(({ id: _elementId, ...element }) => element),
    });

    const copy = duplicateType(order, new Set(["Order"]));

    expect(withoutIds(copy)).toEqual({ ...withoutIds(order), name: "Order2" });
  });

  it("gives the copy and each of its elements a new id", () => {
    const copy = duplicateType(order, new Set(["Order"]));

    expect(copy.id).not.toBe(order.id);
    const originalElementIds = new Set(
      order.elements.map((element) => element.id),
    );
    for (const element of copy.elements) {
      expect(originalElementIds.has(element.id)).toBe(false);
    }
    expect(new Set(copy.elements.map((element) => element.id)).size).toBe(
      copy.elements.length,
    );
  });

  it("picks a name none of the taken names is", () => {
    expect(
      duplicateType(order, new Set(["Order", "Order2", "Order3"])).name,
    ).toBe("Order4");
    expect(
      duplicateType({ ...order, name: "Type1" }, new Set(["Type1"])).name,
    ).toBe("Type2");
  });

  it("shares no object with the original", () => {
    const copy = duplicateType(order, new Set(["Order"]));

    expect(copy.elements).not.toBe(order.elements);
    copy.elements[0]!.name = "renamed";
    copy.elements.push({
      id: "3c4d5e6f-7a8b-4c9d-8e0f-1a2b3c4d5e6f",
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

const cooling: DifferentialEquation = {
  id: "4d5e6f7a-8b9c-4d0e-9f1a-2b3c4d5e6f7a",
  name: "Cooling",
  title: "Newton's law of cooling",
  colorId: order.id,
  code: "return { priority: -parameters.cooling_rate * token.priority };",
  arity: 2,
};

describe("duplicateDifferentialEquation", () => {
  it("copies every field but the id and the name", () => {
    const copy = duplicateDifferentialEquation(cooling, new Set(["Cooling"]));

    expect(copy).toEqual({ ...cooling, id: copy.id, name: "Cooling2" });
    expect(copy.id).not.toBe(cooling.id);
  });

  it("picks a name none of the taken names is", () => {
    expect(
      duplicateDifferentialEquation(cooling, new Set(["Cooling", "Cooling2"]))
        .name,
    ).toBe("Cooling3");
  });

  it("copies an equation that has no token type", () => {
    expect(
      duplicateDifferentialEquation(
        { ...cooling, colorId: null },
        new Set(["Cooling"]),
      ).colorId,
    ).toBeNull();
  });
});

const coolingRate: Parameter = {
  id: "5e6f7a8b-9c0d-4e1f-8a2b-3c4d5e6f7a8b",
  name: "cooling_rate",
  title: "Cooling rate",
  type: "real",
  defaultValue: "0.25",
};

describe("duplicateParameter", () => {
  it("copies every field but the id and the name", () => {
    const copy = duplicateParameter(coolingRate, new Set(["cooling_rate"]));

    expect(copy).toEqual({
      ...coolingRate,
      id: copy.id,
      name: "cooling_rate_2",
    });
    expect(copy.id).not.toBe(coolingRate.id);
  });

  it("picks a name none of the taken names is", () => {
    expect(
      duplicateParameter(
        coolingRate,
        new Set(["cooling_rate", "cooling_rate_2"]),
      ).name,
    ).toBe("cooling_rate_3");
    expect(
      duplicateParameter(
        { ...coolingRate, name: "param1" },
        new Set(["param1"]),
      ).name,
    ).toBe("param2");
  });

  it("cuts a name that would be too long with its number", () => {
    const longest = "a".repeat(ENTITY_NAME_MAX_LENGTH);

    const { name } = duplicateParameter(
      { ...coolingRate, name: longest },
      new Set([longest]),
    );

    expect(isEntityName("parameter", name)).toBe(true);
    expect(name).not.toBe(longest);
  });
});
