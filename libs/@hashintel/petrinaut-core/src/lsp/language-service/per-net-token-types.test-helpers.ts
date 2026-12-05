import { createSDCPN } from "./create-sdcpn.test-helpers";

import type { SDCPN } from "../../types/sdcpn";

/**
 * A document whose root net and whose components each define a token type
 * `Customer`, with different attributes:
 *
 * - the root net's has `priority` (integer) and `patience` (real);
 * - the component `Desk`'s has `wait_time` (real);
 * - the component `Kiosk`'s has `ticket` (integer). `Kiosk` is the last net
 *   of the document and nothing instantiates it: a lookup that merges the
 *   types of every net by id finds this one for all of them.
 *
 * The root transition `Serve` takes one token from the root place `Queue`
 * and one from the port `Leaving` of `FrontDesk`, an instance of `Desk`, and
 * puts one into the root place `Served` and one into the port `Arriving`.
 * The root equation `Impatience` and `Desk`'s equation `Waiting` are each
 * over the `Customer` of their own net, and `Desk`'s transition `Handle`
 * moves a token from `Arriving` to `Leaving`.
 */
export const twoCustomerTypesNet = (
  code: {
    lambdaCode?: string;
    transitionKernelCode?: string;
    equationCode?: string;
  } = {},
): SDCPN => ({
  ...createSDCPN({
    types: [
      {
        id: "Customer",
        elements: [
          { id: "priority", type: "integer" },
          { id: "patience", type: "real" },
        ],
      },
    ],
    places: [
      { id: "Queue", colorId: "Customer" },
      { id: "Served", colorId: "Customer" },
    ],
    differentialEquations: [
      {
        id: "Impatience",
        colorId: "Customer",
        code: code.equationCode ?? "return { patience: -1 };",
      },
    ],
    transitions: [
      {
        id: "Serve",
        inputArcs: [
          { placeId: "Queue", weight: 1, type: "standard" },
          {
            endpoint: {
              kind: "componentPort",
              componentInstanceId: "FrontDesk",
              portPlaceId: "Leaving",
            },
            weight: 1,
            type: "standard",
          },
        ],
        outputArcs: [
          { placeId: "Served", weight: 1 },
          {
            endpoint: {
              kind: "componentPort",
              componentInstanceId: "FrontDesk",
              portPlaceId: "Arriving",
            },
            weight: 1,
          },
        ],
        lambdaCode:
          code.lambdaCode ??
          'return input.Queue[0].priority > 0 && input["FrontDesk::Leaving"][0].wait_time > 1;',
        transitionKernelCode:
          code.transitionKernelCode ??
          [
            "return {",
            "  Served: [{ priority: input.Queue[0].priority, patience: input.Queue[0].patience }],",
            '  "FrontDesk::Arriving": [{ wait_time: input["FrontDesk::Leaving"][0].wait_time }],',
            "};",
          ].join("\n"),
      },
    ],
  }),
  componentInstances: [
    {
      id: "FrontDesk",
      component: { id: "Desk" },
      parameterValues: {},
      x: 0,
      y: 0,
    },
  ],
  components: [
    {
      id: "Desk",
      types: [
        {
          id: "Customer",
          iconSlug: "circle",
          displayColor: "#00FF00",
          elements: [{ id: "wait_time", type: "real" }],
        },
      ],
      places: [
        {
          id: "Arriving",
          colorId: "Customer",
          dynamicsEnabled: false,
          isPort: true,
          x: 0,
          y: 0,
        },
        {
          id: "Leaving",
          colorId: "Customer",
          dynamicsEnabled: false,
          isPort: true,
          x: 0,
          y: 0,
        },
      ],
      transitions: [
        {
          id: "Handle",
          inputArcs: [{ placeId: "Arriving", weight: 1, type: "standard" }],
          outputArcs: [{ placeId: "Leaving", weight: 1 }],
          lambdaType: "predicate",
          lambdaCode: "return input.Arriving[0].wait_time >= 0;",
          transitionKernelCode:
            "return { Leaving: [{ wait_time: input.Arriving[0].wait_time + 1 }] };",
          x: 0,
          y: 0,
        },
      ],
      differentialEquations: [
        {
          id: "Waiting",
          colorId: "Customer",
          code: "return { wait_time: 1 };",
          arity: 1,
        },
      ],
      parameters: [],
    },
    {
      id: "Kiosk",
      types: [
        {
          id: "Customer",
          iconSlug: "circle",
          displayColor: "#0000FF",
          elements: [{ id: "ticket", type: "integer" }],
        },
      ],
      places: [],
      transitions: [],
      differentialEquations: [],
      parameters: [],
    },
  ],
});
