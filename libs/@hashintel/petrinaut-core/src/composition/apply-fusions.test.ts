import { describe, expect, it } from "vitest";

import { applyFusions } from "./apply-fusions";

import type { Color, Place, Transition } from "../types/sdcpn";

const place = (id: string, overrides: Partial<Place> = {}): Place => ({
  id,
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
  ...overrides,
});

const transition = (
  id: string,
  overrides: Partial<Transition> = {},
): Transition => ({
  id,
  inputArcs: [],
  outputArcs: [],
  lambdaType: "predicate",
  lambdaCode: "",
  transitionKernelCode: "",
  x: 0,
  y: 0,
  ...overrides,
});

const color = (id: string, elements: Color["elements"]): Color => ({
  id,
  iconSlug: "circle",
  displayColor: "#000",
  elements,
});

describe("applyFusions", () => {
  it("keeps the root place's id and moves the port's arcs onto it", () => {
    const net = {
      places: [place("Buffer"), place("M1::In")],
      transitions: [
        transition("M1::Work", {
          inputArcs: [{ placeId: "M1::In", weight: 2, type: "standard" }],
        }),
        transition("Feed", {
          outputArcs: [{ placeId: "Buffer", weight: 1 }],
        }),
      ],
      types: [],
    };

    const { aliases } = applyFusions(net, [
      { name: "Belt", placeIds: ["Buffer", "M1::In"] },
    ]);

    expect([...aliases]).toEqual([["M1::In", "Buffer"]]);
    expect(net.places.map(({ id }) => id)).toEqual(["Buffer"]);
    expect(net.transitions[0]!.inputArcs).toEqual([
      { placeId: "Buffer", weight: 2, type: "standard" },
    ]);
  });

  it("fuses two ports into the first one, which keeps its id", () => {
    const net = {
      places: [place("M1::Out"), place("M2::In")],
      transitions: [
        transition("M1::Work", {
          outputArcs: [{ placeId: "M1::Out", weight: 1 }],
        }),
        transition("M2::Work", {
          inputArcs: [{ placeId: "M2::In", weight: 1, type: "standard" }],
        }),
      ],
      types: [],
    };

    const { aliases } = applyFusions(net, [
      { name: "Conveyor", placeIds: ["M1::Out", "M2::In"] },
    ]);

    expect([...aliases]).toEqual([["M2::In", "M1::Out"]]);
    expect(net.places.map(({ id }) => id)).toEqual(["M1::Out"]);
    expect(net.transitions[1]!.inputArcs[0]!.placeId).toBe("M1::Out");
  });

  it("chains fusions that share a place into one set led by the outermost place", () => {
    const net = {
      places: [place("A::B::Deep"), place("A::Mid"), place("Top")],
      transitions: [],
      types: [],
    };

    const { aliases } = applyFusions(net, [
      { name: "F1", placeIds: ["A::B::Deep", "A::Mid"] },
      { name: "F2", placeIds: ["A::Mid", "Top"] },
    ]);

    expect(Object.fromEntries(aliases)).toEqual({
      "A::B::Deep": "Top",
      "A::Mid": "Top",
    });
    expect(net.places.map(({ id }) => id)).toEqual(["Top"]);
  });

  it("keeps the id of a port fused inside its component and in the net above", () => {
    const net = {
      places: [place("A::Out"), place("A::B::Deep"), place("C::In")],
      transitions: [],
      types: [],
    };

    applyFusions(net, [
      { name: "Inner", placeIds: ["A::Out", "A::B::Deep"] },
      { name: "Outer", placeIds: ["A::Out", "C::In"] },
    ]);

    expect(net.places.map(({ id }) => id)).toEqual(["A::Out"]);
  });

  it("leaves the place of a one-member fusion as it is, whether or not another fusion merges anything", () => {
    const lone = { name: "Conveyor", placeIds: ["M1::Out"] };
    const ports = () => ({
      places: [place("M1::Out"), place("M2::In"), place("M3::In")],
      transitions: [],
      types: [],
    });
    const alone = ports();
    const beside = ports();

    const { aliases } = applyFusions(alone, [lone]);
    applyFusions(beside, [
      lone,
      { name: "F2", placeIds: ["M2::In", "M3::In"] },
    ]);

    expect(aliases.size).toBe(0);
    expect(alone.places).toEqual(ports().places);
    expect(beside.places).toEqual([place("M1::Out"), place("M2::In")]);
  });

  it("keeps arcs of different kinds onto one fused place apart, in their order", () => {
    const net = {
      places: [place("Buffer"), place("M1::In")],
      transitions: [
        transition("Take", {
          inputArcs: [
            { placeId: "Buffer", weight: 1, type: "standard" },
            { placeId: "M1::In", weight: 1, type: "read" },
          ],
        }),
      ],
      types: [],
    };

    applyFusions(net, [{ name: "F1", placeIds: ["Buffer", "M1::In"] }]);

    expect(net.transitions[0]!.inputArcs).toEqual([
      { placeId: "Buffer", weight: 1, type: "standard" },
      { placeId: "Buffer", weight: 1, type: "read" },
    ]);
  });

  it("throws when a transition reaches one fused place through two arcs of a kind", () => {
    const fusedTwice = (arcs: Partial<Transition>) => ({
      places: [place("Buffer"), place("M1::In")],
      transitions: [transition("Take", arcs)],
      types: [],
    });
    const groups = [{ name: "F1", placeIds: ["Buffer", "M1::In"] }];

    expect(() =>
      applyFusions(
        fusedTwice({
          inputArcs: [
            { placeId: "Buffer", weight: 1, type: "standard" },
            { placeId: "M1::In", weight: 2, type: "standard" },
          ],
        }),
        groups,
      ),
    ).toThrow(/`Take` reaches one fused place through two arcs/);
    expect(() =>
      applyFusions(
        fusedTwice({
          outputArcs: [
            { placeId: "M1::In", weight: 1 },
            { placeId: "Buffer", weight: 1 },
          ],
        }),
        groups,
      ),
    ).toThrow(/two arcs of the same kind/);
  });

  it("gives the fused place the capacity and dynamics a member declares", () => {
    const net = {
      places: [
        place("Buffer", { colorId: "RootPart" }),
        place("M1::In", {
          colorId: "M1::Part",
          capacity: 4,
          dynamicsEnabled: true,
          dynamics: [{ differentialEquationId: "M1::Cool" }],
        }),
      ],
      transitions: [],
      types: [
        color("RootPart", [{ id: "weight", type: "real" }]),
        color("M1::Part", [{ id: "weight", type: "real" }]),
      ],
    };

    const { dynamicsDonors } = applyFusions(net, [
      { name: "F1", placeIds: ["Buffer", "M1::In"] },
    ]);

    expect(net.places).toMatchObject([
      {
        id: "Buffer",
        colorId: "RootPart",
        capacity: 4,
        dynamicsEnabled: true,
        dynamics: [{ differentialEquationId: "M1::Cool" }],
      },
    ]);
    // The equations came with `M1::In`, so its parameter values go with them.
    expect([...dynamicsDonors]).toEqual([["Buffer", "M1::In"]]);
  });

  it("lets two instances of one component share the dynamics of a fused port", () => {
    const cooled = (id: string, instance: string) =>
      place(id, {
        dynamicsEnabled: true,
        dynamics: [{ differentialEquationId: `${instance}::Cool` }],
      });
    const net = {
      places: [cooled("A::Bath", "A"), cooled("B::Bath", "B")],
      transitions: [],
      types: [],
    };

    const { dynamicsDonors } = applyFusions(
      net,
      [{ name: "F1", placeIds: ["A::Bath", "B::Bath"] }],
      new Map([
        ["A::Cool", "Bath/Cool"],
        ["B::Cool", "Bath/Cool"],
      ]),
    );

    expect(net.places).toMatchObject([
      { id: "A::Bath", dynamics: [{ differentialEquationId: "A::Cool" }] },
    ]);
    expect(dynamicsDonors.size).toBe(0);
  });

  it("throws on members that run equations two nets each define under one id", () => {
    const cooled = (id: string, instance: string) =>
      place(id, {
        dynamicsEnabled: true,
        dynamics: [{ differentialEquationId: `${instance}::Cool` }],
      });

    expect(() =>
      applyFusions(
        {
          places: [cooled("A::Bath", "A"), cooled("B::Bath", "B")],
          transitions: [],
          types: [],
        },
        [{ name: "F1", placeIds: ["A::Bath", "B::Bath"] }],
        new Map([
          ["A::Cool", "Bath/Cool"],
          ["B::Cool", "Kiln/Cool"],
        ]),
      ),
    ).toThrow(/different differential equations/);
  });

  it("throws on members that run different equations, or hold different capacities", () => {
    const groups = [{ name: "F1", placeIds: ["A::Bath", "B::Bath"] }];
    const running = (id: string, equationId: string) =>
      place(id, {
        dynamicsEnabled: true,
        dynamics: [{ differentialEquationId: equationId }],
      });

    expect(() =>
      applyFusions(
        {
          places: [
            running("A::Bath", "A::Cool"),
            running("B::Bath", "B::Heat"),
          ],
          transitions: [],
          types: [],
        },
        groups,
      ),
    ).toThrow(/different differential equations/);
    expect(() =>
      applyFusions(
        {
          places: [
            place("A::Bath", { capacity: 3 }),
            place("B::Bath", { capacity: 5 }),
          ],
          transitions: [],
          types: [],
        },
        groups,
      ),
    ).toThrow(/different capacities/);
  });

  it("throws on members of different token types", () => {
    const net = {
      places: [
        place("Buffer", { colorId: "RootPart" }),
        place("M1::In", { colorId: "M1::Part" }),
      ],
      transitions: [],
      types: [
        color("RootPart", [{ id: "weight", type: "real" }]),
        color("M1::Part", [{ id: "count", type: "integer" }]),
      ],
    };

    expect(() =>
      applyFusions(net, [{ name: "Shared", placeIds: ["Buffer", "M1::In"] }]),
    ).toThrow(/different token types/);
  });
});
