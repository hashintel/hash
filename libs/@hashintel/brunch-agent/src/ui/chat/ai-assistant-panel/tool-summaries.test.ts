import { describe, expect, test } from "vitest";

import { summarizePetrinautAiToolCall } from "./tool-summaries";

import type { SDCPN } from "@hashintel/petrinaut-core";

const definition: SDCPN = {
  differentialEquations: [],
  parameters: [
    {
      id: "arrival_rate",
      name: "Arrival rate",
      type: "real",
      defaultValue: "1",
    },
  ],
  places: [
    {
      colorId: null,
      dynamicsEnabled: false,
      id: "Buffer",
      x: 0,
      y: 0,
    },
  ],
  transitions: [
    {
      id: "Ship",
      inputArcs: [],
      lambdaCode: "return true;",
      lambdaType: "predicate",
      outputArcs: [],
      transitionKernelCode: "return tokens;",
      x: 0,
      y: 0,
    },
  ],
  types: [],
};

describe("summarizePetrinautAiToolCall", () => {
  test("names an entity by its ID, and a parameter by its existing name when an update omits one", () => {
    expect(
      summarizePetrinautAiToolCall(
        {
          input: {
            placeId: "Buffer",
            update: { dynamicsEnabled: true },
          },
          toolName: "updatePlace",
        },
        { definition },
      ).title,
    ).toBe("Updated place Buffer");

    expect(
      summarizePetrinautAiToolCall(
        {
          input: {
            position: { x: 10, y: 20 },
            transitionId: "Ship",
          },
          toolName: "updateTransitionPosition",
        },
        { definition },
      ).title,
    ).toBe("Moved transition Ship");

    expect(
      summarizePetrinautAiToolCall(
        {
          input: {
            parameterId: "arrival_rate",
            update: { defaultValue: "2" },
          },
          toolName: "updateParameter",
        },
        { definition },
      ).title,
    ).toBe("Updated parameter Arrival rate");
  });

  test("prefers a parameter's updated name while retaining its previous name as detail", () => {
    expect(
      summarizePetrinautAiToolCall(
        {
          input: {
            parameterId: "arrival_rate",
            update: { name: "Demand rate" },
          },
          toolName: "updateParameter",
        },
        { definition },
      ),
    ).toMatchObject({
      detail: "Previous name: Arrival rate",
      title: "Updated parameter Demand rate",
    });
  });

  test("says which ID an entity had and which it takes, and shows it under the new one", () => {
    expect(
      summarizePetrinautAiToolCall(
        {
          input: { kind: "place", id: "Buffer", to: "Stock" },
          toolName: "renameEntity",
        },
        { definition },
      ),
    ).toEqual({
      title: "Renamed place Buffer to Stock",
      target: { kind: "selection", item: { type: "place", id: "Stock" } },
    });
    expect(
      summarizePetrinautAiToolCall(
        {
          input: {
            kind: "typeElement",
            id: "weight",
            to: "mass",
            ownerId: "Parcel",
          },
          toolName: "renameEntity",
        },
        { definition },
      ),
    ).toEqual({
      title: "Renamed type element weight to mass",
      target: { kind: "selection", item: { type: "type", id: "Parcel" } },
    });
  });

  test("names the requested action when asked for action wording", () => {
    const removal = {
      input: { placeId: "Buffer" },
      toolName: "removePlace",
    } as const;
    expect(
      summarizePetrinautAiToolCall(removal, { definition, wording: "action" })
        .title,
    ).toBe("Remove place Buffer");
    expect(summarizePetrinautAiToolCall(removal, { definition }).title).toBe(
      "Removed place Buffer",
    );
    expect(
      summarizePetrinautAiToolCall(
        {
          input: {
            arcDirection: "input",
            placeId: "Buffer",
            transitionId: "Ship",
            type: "read",
            weight: 1,
          },
          toolName: "addArc",
        },
        { definition, wording: "action" },
      ),
    ).toMatchObject({
      detail: "Buffer <-> Ship",
      title: "Add read input arc",
    });
    // Until the change is confirmed, the entity still has the ID it had.
    expect(
      summarizePetrinautAiToolCall(
        {
          input: { kind: "place", id: "Buffer", to: "Stock" },
          toolName: "renameEntity",
        },
        { definition, wording: "action" },
      ),
    ).toEqual({
      title: "Rename place Buffer to Stock",
      target: { kind: "selection", item: { type: "place", id: "Buffer" } },
    });
  });

  test("names a component's parameter by the name it has in that component", () => {
    const composed: SDCPN = {
      ...definition,
      components: [
        {
          id: "Dock",
          places: [],
          transitions: [],
          types: [],
          differentialEquations: [],
          parameters: [
            {
              id: "arrival_rate",
              name: "Truck arrival rate",
              type: "real",
              defaultValue: "1",
            },
          ],
        },
      ],
    };
    expect(
      summarizePetrinautAiToolCall(
        {
          input: { parameterId: "arrival_rate", targetComponentId: "Dock" },
          toolName: "removeParameter",
        },
        { definition: composed },
      ).title,
    ).toBe("Removed parameter Truck arrival rate");
    expect(
      summarizePetrinautAiToolCall(
        {
          input: { parameterId: "arrival_rate" },
          toolName: "removeParameter",
        },
        { definition: composed },
      ).title,
    ).toBe("Removed parameter Arrival rate");
  });

  test("summarizes typed input arcs from AI addArc calls", () => {
    expect(
      summarizePetrinautAiToolCall(
        {
          input: {
            arcDirection: "input",
            placeId: "Buffer",
            transitionId: "Ship",
            type: "read",
            weight: 1,
          },
          toolName: "addArc",
        },
        { definition },
      ),
    ).toMatchObject({
      detail: "Buffer <-> Ship",
      title: "Added read input arc",
    });
  });
});
