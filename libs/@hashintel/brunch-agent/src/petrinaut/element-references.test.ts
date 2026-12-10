import { describe, expect, test } from "vitest";

import { generateArcId } from "@hashintel/petrinaut-core";

import {
  createdIdOf,
  resolveElementReferences,
  resolvesElementReferences,
  storedIdIn,
} from "./element-references";

const placeId = "804f5a1e-0000-4000-8000-000000000001";
const transitionId = "622c0d3a-0000-4000-8000-000000000002";
const typeId = "aaaa0000-0000-4000-8000-000000000003";

const assigned: Record<string, string> = {
  "804f": placeId,
  "622c": transitionId,
  aaaa: typeId,
  "1000": "10000000-0000-4000-8000-000000000004",
};
const storedOf = storedIdIn(assigned);

describe("resolveElementReferences", () => {
  test("resolves addArc's transition and place", () => {
    const { input, resolved } = resolveElementReferences({
      toolName: "addArc",
      input: {
        transitionId: "622c",
        arcDirection: "input",
        placeId: "804f",
        weight: 1,
      },
      storedOf,
    });
    expect(input).toEqual({
      transitionId,
      arcDirection: "input",
      placeId,
      weight: 1,
    });
    expect(resolved).toEqual({ "622c": transitionId, "804f": placeId });
  });

  test("resolves an arc endpoint given as an object", () => {
    const { input } = resolveElementReferences({
      toolName: "addArc",
      input: {
        transitionId: "622c",
        arcDirection: "output",
        endpoint: { kind: "place", placeId: "804f" },
        weight: 2,
      },
      storedOf,
    });
    expect(input).toMatchObject({ endpoint: { kind: "place", placeId } });
  });

  test("resolves an update and a removal of an existing element, and leaves a name that equals a short ID", () => {
    expect(
      resolveElementReferences({
        toolName: "updatePlace",
        input: { placeId: "804f", update: { name: "1000", colorId: "aaaa" } },
        storedOf,
      }),
    ).toEqual({
      input: { placeId, update: { name: "1000", colorId: typeId } },
      resolved: { "804f": placeId, aaaa: typeId },
    });
    expect(
      resolveElementReferences({
        toolName: "removeTransition",
        input: { transitionId: "622c" },
        storedOf,
      }).input,
    ).toEqual({ transitionId });
  });

  test("resolves both IDs inside a generated arc ID", () => {
    const { input, resolved } = resolveElementReferences({
      toolName: "deleteItemsByIds",
      input: {
        items: [
          {
            type: "arc",
            id: generateArcId({ inputId: "place:804f", outputId: "622c" }),
          },
          { type: "place", id: "804f" },
        ],
      },
      storedOf,
    });
    expect(input).toEqual({
      items: [
        {
          type: "arc",
          id: generateArcId({
            inputId: `place:${placeId}`,
            outputId: transitionId,
          }),
        },
        { type: "place", id: placeId },
      ],
    });
    expect(resolved).toEqual({ "804f": placeId, "622c": transitionId });
  });

  test("leaves a create's own ID and resolves its references", () => {
    const { input, resolved } = resolveElementReferences({
      toolName: "addTransition",
      input: {
        id: "622c",
        name: "Ship",
        inputArcs: [{ placeId: "804f", weight: 1, type: "standard" }],
        outputArcs: [
          { endpoint: { kind: "place", placeId: "804f" }, weight: 1 },
        ],
        lambdaType: "predicate",
        lambdaCode: "export default Lambda(() => 1000 > 804);",
        transitionKernelCode: "",
      },
      storedOf,
    });
    expect(input).toMatchObject({
      id: "622c",
      inputArcs: [{ placeId }],
      outputArcs: [{ endpoint: { placeId } }],
      lambdaCode: "export default Lambda(() => 1000 > 804);",
    });
    expect(resolved).toEqual({ "804f": placeId });
  });

  test("leaves a four-character hex string in a name or an expression", () => {
    const { input, resolved } = resolveElementReferences({
      toolName: "addPlace",
      input: {
        id: "new-place",
        name: "1000",
        colorId: null,
        dynamicsEnabled: false,
        x: 0,
        y: 0,
      },
      storedOf,
    });
    expect(input).toMatchObject({ id: "new-place", name: "1000" });
    expect(resolved).toEqual({});
  });

  test("passes a full UUID or an invented ID as written", () => {
    const { input, resolved } = resolveElementReferences({
      toolName: "addArc",
      input: {
        transitionId,
        arcDirection: "input",
        placeId: "invented-place",
        weight: 1,
      },
      storedOf,
    });
    expect(input).toMatchObject({ transitionId, placeId: "invented-place" });
    expect(resolved).toEqual({});
  });

  test("resolves a reflection's net element addresses and nothing else in a commit", () => {
    const { input, resolved } = resolveElementReferences({
      toolName: "ledger_commit",
      input: {
        entries: [
          ["entity/create", { name: "804f" }],
          [
            "reflection/create",
            {
              text: "Shipping starts at 622c.",
              netElements: [{ id: "622c" }, { id: "804f", kind: "place" }],
            },
          ],
        ],
      },
      storedOf,
    });
    expect(input).toEqual({
      entries: [
        ["entity/create", { name: "804f" }],
        [
          "reflection/create",
          {
            text: "Shipping starts at 622c.",
            netElements: [{ id: transitionId }, { id: placeId, kind: "place" }],
          },
        ],
      ],
    });
    expect(resolved).toEqual({ "622c": transitionId, "804f": placeId });
  });

  test("refuses a tool whose reference positions it does not know", () => {
    expect(resolvesElementReferences("readNetOutline")).toBe(false);
    expect(resolvesElementReferences("addPlace")).toBe(true);
    expect(resolvesElementReferences("ledger_commit")).toBe(true);
    expect(() =>
      resolveElementReferences({
        toolName: "readNetOutline",
        input: {},
        storedOf,
      }),
    ).toThrow(
      "No element reference positions are known for the tool readNetOutline.",
    );
  });
});

describe("createdIdOf", () => {
  test("names the ID a create gives its new element", () => {
    expect(createdIdOf("addPlace", { id: "804f" })).toBe("804f");
    expect(createdIdOf("updatePlace", { placeId: "804f" })).toBeUndefined();
  });
});

describe("storedIdIn", () => {
  test("reads only the map's own entries", () => {
    expect(storedIdIn({ "804f": placeId })("804f")).toBe(placeId);
    expect(storedIdIn({})("constructor")).toBeUndefined();
    expect(storedIdIn(undefined)("804f")).toBeUndefined();
  });
});
