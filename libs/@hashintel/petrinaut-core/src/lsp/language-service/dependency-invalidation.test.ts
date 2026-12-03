import ts from "@typescript/typescript6";
import { describe, expect, it } from "vitest";

import { checkDefinition } from "../../diagnostics";
import { createJsonDocHandle } from "../../handle";
import { createPetrinaut } from "../../instance/instance";
import { SOURCE_PREDICATE_IN_TIMED_NET_CODE } from "./check-net-timing";
import { createSDCPN } from "./create-sdcpn.test-helpers";

import type { SDCPN } from "../../types/sdcpn";

/**
 * Code that never changes can still stop compiling when something it depends
 * on changes: the id of a token element, of a parameter or of a place an arc
 * keys input by, or the arc itself. Each case here applies one change that
 * does not touch any code and asserts the compiler reports it.
 *
 * An id changed through the instance is carried into the code that reads it,
 * so the cases that change an id edit the document as a host would by hand.
 */

const errorsOf = (sdcpn: SDCPN) =>
  checkDefinition(sdcpn).itemDiagnostics.flatMap((item) =>
    item.diagnostics
      .filter((diag) => diag.category === ts.DiagnosticCategory.Error)
      .map((diag) => ({
        code: diag.code,
        message: ts.flattenDiagnosticMessageText(diag.messageText, "\n"),
      })),
  );

const cleanNet = () =>
  createSDCPN({
    types: [
      {
        id: "Item",
        elements: [{ id: "level", type: "real" }],
      },
    ],
    parameters: [
      {
        id: "decay_rate",
        name: "Decay rate",
        type: "real",
        defaultValue: "0.02",
      },
    ],
    differentialEquations: [
      {
        id: "Decay",
        colorId: "Item",
        arity: 1,
        code: `export default Dynamics(({ level }, parameters) => ({
          level: -parameters.decay_rate * level,
        }));`,
      },
    ],
    places: [
      {
        id: "Store",
        colorId: "Item",
        dynamicsEnabled: true,
        dynamics: [{ differentialEquationId: "Decay" }],
      },
      { id: "Shipped", colorId: "Item" },
    ],
    transitions: [
      {
        id: "Ship",
        lambdaType: "predicate",
        inputArcs: [{ placeId: "Store", weight: 1, type: "standard" }],
        outputArcs: [{ placeId: "Shipped", weight: 1 }],
        lambdaCode: `export default Lambda((input) => input.Store[0].level > 0);`,
        transitionKernelCode: `export default TransitionKernel((input) => ({
          Shipped: [{ level: input.Store[0].level }],
        }));`,
      },
    ],
  });

const mutated = (
  change: (mutations: ReturnType<typeof createPetrinaut>["mutations"]) => void,
) => {
  const instance = createPetrinaut({
    document: createJsonDocHandle({
      initial: cleanNet(),
      capabilities: { disabledExtensions: [] },
    }),
  });
  change(instance.mutations);
  const definition = instance.definition.get();
  instance.dispose();
  return definition;
};

describe("dependency changes invalidate untouched code", () => {
  it("starts compiler-clean", () => {
    expect(errorsOf(cleanNet())).toEqual([]);
  });

  it("a token element under another id dirties dynamics and transition code that read it", () => {
    const net = cleanNet();
    const errors = errorsOf({
      ...net,
      types: net.types.map((type) => ({
        ...type,
        elements: type.elements.map((element) =>
          element.id === "level" ? { ...element, id: "quantity" } : element,
        ),
      })),
    });
    expect(errors.length).toBeGreaterThanOrEqual(2);
    expect(errors.every((error) => /level/u.test(error.message))).toBe(true);
  });

  it("a parameter under another id dirties dynamics that read it", () => {
    const net = cleanNet();
    const errors = errorsOf({
      ...net,
      parameters: net.parameters.map((parameter) =>
        parameter.id === "decay_rate"
          ? { ...parameter, id: "pick_rate" }
          : parameter,
      ),
    });
    expect(errors).toHaveLength(1);
    expect(errors[0]?.code).toBe(2339);
    expect(errors[0]?.message).toContain("decay_rate");
  });

  it("a place under another id dirties transition code keyed by it", () => {
    const net = cleanNet();
    const errors = errorsOf({
      ...net,
      places: net.places.map((place) =>
        place.id === "Store" ? { ...place, id: "Warehouse" } : place,
      ),
      transitions: net.transitions.map((transition) => ({
        ...transition,
        inputArcs: transition.inputArcs.map((arc) =>
          arc.placeId === "Store" ? { ...arc, placeId: "Warehouse" } : arc,
        ),
      })),
    });
    expect(errors.length).toBeGreaterThanOrEqual(2);
    expect(errors.every((error) => /Store/u.test(error.message))).toBe(true);
  });

  it("removing an input arc dirties transition code that read its tokens", () => {
    const errors = errorsOf(
      mutated((mutations) =>
        mutations.removeArc({
          transitionId: "Ship",
          arcDirection: "input",
          placeId: "Store",
        }),
      ),
    );
    const compilerErrors = errors.filter(
      (error) => error.code !== SOURCE_PREDICATE_IN_TIMED_NET_CODE,
    );
    // Without the arc the input type is `Record<string, never>`, so the read
    // of `input.Store` yields `never` and the error lands on `.level`.
    expect(compilerErrors.length).toBeGreaterThanOrEqual(2);
    expect(
      compilerErrors.every((error) => /Store|never/u.test(error.message)),
    ).toBe(true);
    // The arc was the predicate's only input, and the net's dynamics make
    // it timed, so the transition's shape is reported as well.
    expect(errors).toHaveLength(compilerErrors.length + 1);
  });

  it("turning an input arc into an inhibitor removes its tokens from the input type", () => {
    const errors = errorsOf(
      mutated((mutations) =>
        mutations.updateArcType({
          transitionId: "Ship",
          placeId: "Store",
          type: "inhibitor",
        }),
      ),
    );
    expect(errors.length).toBeGreaterThanOrEqual(2);
    expect(errors.every((error) => /Store|never/u.test(error.message))).toBe(
      true,
    );
  });

  it("re-colouring the dynamics-bearing place to a type without the element dirties the transition, not the dynamics", () => {
    const errors = errorsOf(
      mutated((mutations) => {
        mutations.addType({
          id: "Crate",
          iconSlug: "circle",
          displayColor: "#00AA00",
          elements: [{ id: "count", type: "integer" }],
        });
        mutations.updatePlace({
          placeId: "Store",
          update: {
            colorId: "Crate",
            dynamicsEnabled: false,
            dynamics: [],
          },
        });
      }),
    );
    expect(errors.length).toBeGreaterThanOrEqual(1);
    expect(errors.every((error) => /level/u.test(error.message))).toBe(true);
  });
});

/**
 * Removing net-level state that nothing reads leaves the model clean. Removing
 * state that code or a place still refers to must either cascade completely in
 * the canonical definition or surface as a compiler error on the code that
 * depended on it; the two cases are separated so hidden damage cannot pass as
 * a clean unused removal.
 */
describe("removing net-level state", () => {
  const withUnused = (
    mutations: ReturnType<typeof createPetrinaut>["mutations"],
  ) => {
    mutations.addType({
      id: "Pallet",
      iconSlug: "square",
      displayColor: "#888888",
      elements: [{ id: "slots", type: "integer" }],
    });
    mutations.addParameter({
      id: "unused_rate",
      name: "Unused rate",
      type: "real",
      defaultValue: "1",
    });
    mutations.addDifferentialEquation({
      id: "Idle",
      colorId: "Pallet",
      arity: 1,
      code: `export default Dynamics((pallet) => ({ slots: 0 }));`,
    });
  };

  it("unused type, element, parameter and equation removals stay compiler-clean", () => {
    const definition = mutated((mutations) => {
      withUnused(mutations);
      mutations.removeTypeElement({ typeId: "Pallet", elementId: "slots" });
      mutations.removeDifferentialEquation({ equationId: "Idle" });
      mutations.removeParameter({ parameterId: "unused_rate" });
      mutations.removeType({ typeId: "Pallet" });
    });
    expect(definition.types.map(({ id }) => id)).toEqual(["Item"]);
    expect(definition.parameters.map(({ id }) => id)).toEqual(["decay_rate"]);
    expect(definition.differentialEquations.map(({ id }) => id)).toEqual([
      "Decay",
    ]);
    expect(errorsOf(definition)).toEqual([]);
  });

  it("removing a referenced parameter dirties the dynamics that read it", () => {
    const errors = errorsOf(
      mutated((mutations) =>
        mutations.removeParameter({ parameterId: "decay_rate" }),
      ),
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]?.code).toBe(2339);
    expect(errors[0]?.message).toContain("decay_rate");
  });

  it("removing a referenced token element dirties every reader of that element", () => {
    const errors = errorsOf(
      mutated((mutations) =>
        mutations.removeTypeElement({ typeId: "Item", elementId: "level" }),
      ),
    );
    // Dynamics and the kernel's output read `level`; the kernel's output row
    // additionally fails as `never` once the type has no elements. A type
    // with no elements delivers no token values, so the lambda and kernel
    // that index `input.Store` fail on the place, which now exposes only
    // `.count`.
    expect(errors.length).toBeGreaterThanOrEqual(3);
    expect(
      errors.every((error) => /level|never|Store/u.test(error.message)),
    ).toBe(true);
    expect(
      errors.filter((error) => /level/u.test(error.message)).length,
    ).toBeGreaterThanOrEqual(1);
    expect(
      errors.filter((error) => /Store/u.test(error.message)).length,
    ).toBeGreaterThanOrEqual(2);
  });

  it("removing a referenced equation clears the place's dynamics reference and stays clean", () => {
    const definition = mutated((mutations) =>
      mutations.removeDifferentialEquation({ equationId: "Decay" }),
    );
    // The cascade is complete in the canonical definition: no place still
    // names the removed equation, so nothing is left half-referenced.
    expect(
      definition.places.find(({ id }) => id === "Store")?.dynamics,
    ).toEqual([]);
    expect(definition.differentialEquations).toEqual([]);
    expect(errorsOf(definition)).toEqual([]);
  });

  it("removing a referenced type uncolours its places and equation and dirties the code that read its tokens", () => {
    const definition = mutated((mutations) =>
      mutations.removeType({ typeId: "Item" }),
    );
    expect(definition.types).toEqual([]);
    expect(definition.places.every(({ colorId }) => colorId === null)).toBe(
      true,
    );
    expect(
      definition.differentialEquations.every(({ colorId }) => colorId === null),
    ).toBe(true);
    // Uncoloured places deliver no token values: code that read `level`
    // through `input.Store[0]` fails on the place, which exposes `.count`.
    // The uncoloured equation's `level` reads and its returned derivative
    // both fail: the former names the element, the latter the `never` the
    // colourless derivative type leaves.
    const errors = errorsOf(definition);
    expect(errors.length).toBeGreaterThanOrEqual(1);
    expect(errors.some((error) => /level/u.test(error.message))).toBe(true);
    expect(
      errors.every((error) => /level|Store|never/u.test(error.message)),
    ).toBe(true);
  });
});
