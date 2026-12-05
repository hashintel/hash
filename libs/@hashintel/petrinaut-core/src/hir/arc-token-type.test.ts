import { describe, expect, it } from "vitest";

import { createArcPlaceResolver } from "../extensions/extensions";
import { twoCustomerTypesNet } from "../lsp/language-service/per-net-token-types.test-helpers";
import { createArcTokenTypeResolver } from "./arc-token-type";

import type { ResolvedLibraries } from "../composition/libraries";
import type { Component, InputArc, SDCPN } from "../types/sdcpn";

const toPort = (
  componentInstanceId: string,
  portPlaceId: string,
): InputArc => ({
  endpoint: { kind: "componentPort", componentInstanceId, portPlaceId },
  weight: 1,
  type: "standard",
});

const toPlace = (placeId: string): InputArc => ({
  placeId,
  weight: 1,
  type: "standard",
});

describe("createArcTokenTypeResolver", () => {
  const sdcpn = twoCustomerTypesNet();
  const desk = sdcpn.components![0]!;

  it("reads the type of a place of the net in that net's types", () => {
    const resolve = createArcTokenTypeResolver(sdcpn);

    expect(resolve(toPlace("Queue"))).toStrictEqual({
      place: sdcpn.places[0],
      tokenType: sdcpn.types[0],
    });
  });

  it("reads the type of a port in the types of the instance's component", () => {
    const resolve = createArcTokenTypeResolver(sdcpn);

    expect(resolve(toPort("FrontDesk", "Leaving"))).toStrictEqual({
      place: desk.places[1],
      tokenType: desk.types[0],
      component: { id: "Desk" },
    });
  });

  it("reads the places of a component in the component's types", () => {
    const resolve = createArcTokenTypeResolver(sdcpn, desk);

    expect(resolve(toPlace("Arriving"))).toStrictEqual({
      place: desk.places[0],
      tokenType: desk.types[0],
    });
    // A place of the root net is no place of the component.
    expect(resolve(toPlace("Queue"))).toBeUndefined();
  });

  it("gives a place no type when its own net has none of that id", () => {
    const resolve = createArcTokenTypeResolver({ ...sdcpn, types: [] });

    expect(resolve(toPlace("Queue"))).toStrictEqual({
      place: sdcpn.places[0],
      tokenType: undefined,
    });
  });

  it("reads the port of a library's component in that component's types", () => {
    const libraryDesk: Component = {
      ...desk,
      types: [
        {
          id: "Customer",
          iconSlug: "circle",
          displayColor: "#FF00FF",
          elements: [{ id: "loyalty", type: "integer" }],
        },
      ],
    };
    const libraries: ResolvedLibraries = new Map([
      [
        "@acme/desks",
        { id: "@acme/desks", name: "Desks", components: [libraryDesk] },
      ],
    ]);
    const imported: SDCPN = {
      ...sdcpn,
      componentInstances: [
        ...(sdcpn.componentInstances ?? []),
        {
          id: "BackDesk",
          component: { from: "@acme/desks", id: "Desk" },
          parameterValues: {},
          x: 0,
          y: 0,
        },
      ],
    };

    const resolve = createArcTokenTypeResolver(imported, imported, {
      libraries,
    });
    expect(resolve(toPort("BackDesk", "Leaving"))).toStrictEqual({
      place: libraryDesk.places[1],
      tokenType: libraryDesk.types[0],
      component: { from: "@acme/desks", id: "Desk" },
    });
    // The document's own `Desk` is another component.
    expect(resolve(toPort("FrontDesk", "Leaving"))?.tokenType).toBe(
      desk.types[0],
    );

    // Without its library the port is not reached.
    expect(
      createArcTokenTypeResolver(imported)(toPort("BackDesk", "Leaving")),
    ).toBeUndefined();
  });

  it("reaches the place `createArcPlaceResolver` reaches", () => {
    const withInnerPlace: SDCPN = {
      ...sdcpn,
      components: [
        {
          ...desk,
          places: [
            ...desk.places,
            {
              id: "Backlog",
              colorId: "Customer",
              dynamicsEnabled: false,
              x: 0,
              y: 0,
            },
          ],
        },
      ],
    };
    const arcs = [
      toPlace("Queue"),
      toPlace("Missing"),
      toPort("FrontDesk", "Leaving"),
      // Not a port: an arc of another net cannot reach it.
      toPort("FrontDesk", "Backlog"),
      toPort("FrontDesk", "Missing"),
      toPort("Missing", "Leaving"),
    ];

    for (const options of [{}, { componentPortsEnabled: false }]) {
      const resolvePlace = createArcPlaceResolver(
        withInnerPlace,
        withInnerPlace,
        options,
      );
      const resolve = createArcTokenTypeResolver(
        withInnerPlace,
        withInnerPlace,
        options,
      );
      expect(arcs.map((arc) => resolve(arc)?.place)).toStrictEqual(
        arcs.map(resolvePlace),
      );
    }
    expect(
      arcs.map(
        (arc) => createArcTokenTypeResolver(withInnerPlace)(arc) !== undefined,
      ),
    ).toEqual([true, false, true, false, false, false]);
  });
});
