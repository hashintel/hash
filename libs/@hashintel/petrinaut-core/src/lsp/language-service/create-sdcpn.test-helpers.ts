import type {
  Color,
  DifferentialEquation,
  Parameter,
  Place,
  SDCPN,
  Transition,
} from "../../types/sdcpn";

type PartialColor = Omit<Partial<Color>, "elements"> & {
  elements?: Array<Partial<Color["elements"][number]>>;
};

/**
 * Helper to simplify writing of initial state for tests. An entity left
 * without an id takes one from its position: `Place1`, `Transition1`,
 * `Color1`, `DE1`, `param1`, and `element1` within a token type.
 */
export function createSDCPN(options?: {
  types?: Array<PartialColor>;
  differentialEquations?: Array<Partial<DifferentialEquation>>;
  places?: Array<Partial<Place>>;
  transitions?: Array<Partial<Transition>>;
  parameters?: Array<Partial<Parameter>>;
}): SDCPN {
  const {
    types = [],
    differentialEquations = [],
    places = [],
    transitions = [],
    parameters = [],
  } = options ?? {};

  return {
    types: types.map((type, index) => ({
      id: type.id ?? `Color${index + 1}`,
      iconSlug: type.iconSlug ?? "circle",
      displayColor: type.displayColor ?? "#FF0000",
      elements: (type.elements ?? []).map((el, elIndex) => ({
        id: el.id ?? `element${elIndex + 1}`,
        type: el.type ?? "real",
      })),
    })),
    differentialEquations: differentialEquations.map((de, index) => ({
      id: de.id ?? `DE${index + 1}`,
      colorId: de.colorId ?? "Color1",
      code: de.code ?? "",
      arity: de.arity ?? 1,
    })),
    places: places.map((place, index) => ({
      id: place.id ?? `Place${index + 1}`,
      colorId: place.colorId ?? null,
      dynamicsEnabled: place.dynamicsEnabled ?? false,
      ...(place.dynamics === undefined ? {} : { dynamics: place.dynamics }),
      ...(place.visualizerCode !== undefined
        ? { visualizerCode: place.visualizerCode }
        : {}),
      x: place.x ?? 0,
      y: place.y ?? 0,
    })),
    transitions: transitions.map((transition, index) => ({
      id: transition.id ?? `Transition${index + 1}`,
      inputArcs: transition.inputArcs ?? [],
      outputArcs: transition.outputArcs ?? [],
      lambdaType: transition.lambdaType ?? "predicate",
      lambdaCode: transition.lambdaCode ?? "",
      transitionKernelCode: transition.transitionKernelCode ?? "",
      x: transition.x ?? 0,
      y: transition.y ?? 0,
    })),
    parameters: parameters.map((param, index) => ({
      id: param.id ?? `param${index + 1}`,
      name: param.name ?? `Param${index + 1}`,
      type: param.type ?? "real",
      defaultValue: param.defaultValue ?? "0",
    })),
  };
}
