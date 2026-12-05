import type { Library, LibraryParameter, LibraryTokenType } from "./libraries";

const rate: LibraryParameter = {
  id: "rate",
  name: "Rate",
  type: "real",
  defaultValue: "1",
};

/**
 * A library with an interface, `Scale`, and a component that runs and has its
 * ports and its parameter, `Belt`.
 */
export const logistics: Library = {
  id: "@hashintel/logistics",
  name: "Logistics",
  components: [
    {
      id: "Scale",
      description: "Weighs what passes",
      ports: [
        { id: "In", direction: "in" },
        { id: "Out", direction: "out" },
      ],
      parameters: [rate],
    },
    {
      id: "Belt",
      ports: [{ id: "In" }, { id: "Out" }],
      parameters: [rate],
      body: {
        places: [
          {
            id: "In",
            colorId: null,
            dynamicsEnabled: false,
            x: 0,
            y: 0,
          },
          {
            id: "Out",
            colorId: null,
            dynamicsEnabled: false,
            x: 200,
            y: 0,
          },
        ],
        transitions: [
          {
            id: "Move",
            inputArcs: [{ placeId: "In", weight: 1, type: "standard" }],
            outputArcs: [{ placeId: "Out", weight: 1 }],
            lambdaType: "predicate",
            lambdaCode: "",
            transitionKernelCode: "",
            x: 100,
            y: 0,
          },
        ],
      },
    },
  ],
};

/**
 * A library with one interface, `Gate`, whose port `In` carries tokens of one
 * element. Two of them differ in the library's id and in that element alone.
 */
export const gateLibrary = (
  id: string,
  element: LibraryTokenType["elements"][number],
): Library => ({
  id,
  name: id,
  components: [
    {
      id: "Gate",
      ports: [
        {
          id: "In",
          tokenType: {
            id: "Parcel",
            displayColor: "#1E90FF",
            elements: [element],
          },
        },
      ],
    },
  ],
});

/**
 * A library with one component that runs, `Tank`. Its body holds a type
 * `Fluid`, an equation `Drain`, a transition `Fill`, and beside its port `In`
 * a place that is no port, `Store`. Two of them differ in the library's id
 * and in the element of `Fluid` alone.
 */
export const tankLibrary = (
  id: string,
  element: LibraryTokenType["elements"][number],
): Library => ({
  id,
  name: id,
  components: [
    {
      id: "Tank",
      ports: [
        {
          id: "In",
          tokenType: {
            id: "Fluid",
            displayColor: "#1E90FF",
            elements: [element],
          },
        },
      ],
      body: {
        types: [
          {
            id: "Fluid",
            iconSlug: "circle",
            displayColor: "#1E90FF",
            elements: [element],
          },
        ],
        differentialEquations: [
          {
            id: "Drain",
            colorId: "Fluid",
            code: "return {};",
            arity: 1,
          },
        ],
        places: [
          {
            id: "In",
            colorId: "Fluid",
            dynamicsEnabled: true,
            dynamics: [{ differentialEquationId: "Drain" }],
            x: 0,
            y: 0,
          },
          {
            id: "Store",
            colorId: "Fluid",
            dynamicsEnabled: false,
            x: 200,
            y: 0,
          },
        ],
        transitions: [
          {
            id: "Fill",
            inputArcs: [{ placeId: "In", weight: 1, type: "standard" }],
            outputArcs: [
              { endpoint: { kind: "place", placeId: "Store" }, weight: 1 },
            ],
            lambdaType: "predicate",
            lambdaCode: "",
            transitionKernelCode: "",
            x: 100,
            y: 0,
          },
        ],
      },
    },
  ],
});
