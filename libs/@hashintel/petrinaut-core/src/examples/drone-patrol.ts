import { GRID_SIZE } from "../document/grid-size";

import type { SDCPN } from "../types/sdcpn";

/**
 * A small typed fleet cycling between hangar and air, with a tempo that is
 * sweepable through the scenario's `launch_rate` and `drain_rate` parameters.
 *
 * Each drone is a typed token carrying `battery` and `altitude`. "Launch"
 * reads the candidate token's battery to scale its stochastic rate — a full
 * battery launches at `launch_rate`, a drained one not at all — and its kernel
 * samples a cruise altitude with `Distribution.Gaussian`, clamped to a 50-unit
 * floor. While airborne, an ODE drains the battery at `drain_rate`, so
 * "ReturnToBase" fires ever faster as charge falls; landing recharges the
 * drone and puts it back on the hangar floor. The `standard_patrol` scenario
 * starts ten fully-charged drones in the hangar.
 *
 * Every place carries a token capacity, so the net is GPU-ready as shipped:
 * the kernels, the dynamics, and the token-reading lambdas all compile to the
 * WebGPU backend.
 */
export const dronePatrol: {
  title: string;
  petriNetDefinition: SDCPN;
} = {
  title: "Drone Patrol",
  petriNetDefinition: {
    description:
      "A small drone fleet cycling between hangar and air. Drones launch at a rate scaled by their battery, drain charge while airborne so the pull back to base grows, and recharge on landing. Sweep launch_rate against drain_rate to trade patrol coverage against battery wear.",
    places: [
      {
        id: "Hangar",
        description:
          "Drones on the ground ready to launch, each carrying its battery level; landing resets it to a full charge. Holds up to 16 drones.",
        colorId: "Drone",
        dynamicsEnabled: false,
        capacity: 16,
        x: 1 * GRID_SIZE,
        y: 6 * GRID_SIZE,
      },
      {
        id: "Airborne",
        description:
          "Drones on patrol. The Flight Battery Drain dynamics lower each drone's battery at drain_rate while its cruise altitude holds. Holds up to 16 drones.",
        colorId: "Drone",
        dynamicsEnabled: true,
        dynamics: [{ differentialEquationId: "FlightBatteryDrain" }],
        capacity: 16,
        x: 21 * GRID_SIZE,
        y: 6 * GRID_SIZE,
      },
    ],
    transitions: [
      {
        id: "Launch",
        description:
          "A hangar drone lifts off at launch_rate scaled by its battery fraction, so a full battery launches at the full rate and a drained one not at all. The kernel keeps the battery and draws a cruise altitude around 100 units with a floor of 50.",
        inputArcs: [
          {
            placeId: "Hangar",
            weight: 1,
            type: "standard",
          },
        ],
        outputArcs: [
          {
            placeId: "Airborne",
            weight: 1,
          },
        ],
        lambdaType: "stochastic",
        lambdaCode: `// A drone lifts off at a rate proportional to its charge: a full battery
// launches at \`launch_rate\`, a drained one not at all.

return parameters.launch_rate * (input.Hangar[0].battery / 100);`,
        transitionKernelCode: `// The battery carries over; the cruise altitude is drawn around 100 units
// with a hard floor of 50.

return {
  Airborne: [
    {
      battery: input.Hangar[0].battery,
      altitude: Distribution.Gaussian(100, 20).map((cruise) =>
        Math.max(50, cruise),
      ),
    },
  ],
};`,
        x: 11 * GRID_SIZE,
        y: 1 * GRID_SIZE,
      },
      {
        id: "ReturnToBase",
        description:
          "An airborne drone heads home at return_rate, rising as its battery drains: a full drone returns at the base rate, a fully drained one at five times that. Landing recharges it to 100 and sets its altitude to zero.",
        inputArcs: [
          {
            placeId: "Airborne",
            weight: 1,
            type: "standard",
          },
        ],
        outputArcs: [
          {
            placeId: "Hangar",
            weight: 1,
          },
        ],
        lambdaType: "stochastic",
        lambdaCode: `// The pull back to base rises as the battery drains: a full drone returns
// at \`return_rate\`, a fully drained one at five times that.

return parameters.return_rate * (1 + (100 - input.Airborne[0].battery) / 25);`,
        transitionKernelCode: `// Landing recharges the drone and puts it on the hangar floor.

return {
  Hangar: [{ battery: 100, altitude: 0 }],
};`,
        x: 11 * GRID_SIZE,
        y: 11 * GRID_SIZE,
      },
    ],
    types: [
      {
        id: "Drone",
        description:
          "A patrol drone, tracked by its battery charge (100 when full) and its current altitude (0 on the ground).",
        iconSlug: "circle",
        displayColor: "#1E90FF",
        elements: [
          {
            id: "battery",
            type: "real",
          },
          {
            id: "altitude",
            type: "real",
          },
        ],
      },
    ],
    differentialEquations: [
      {
        id: "FlightBatteryDrain",
        colorId: "Drone",
        arity: 1,
        code: `// Airborne drones drain charge at a constant rate; cruise altitude holds.
return {
  battery: -parameters.drain_rate,
  altitude: 0,
};`,
      },
    ],
    parameters: [
      {
        id: "launch_rate",
        name: "Launch Rate",
        type: "real",
        defaultValue: "0.6",
      },
      {
        id: "return_rate",
        name: "Return Rate",
        type: "real",
        defaultValue: "0.3",
      },
      {
        id: "drain_rate",
        name: "Drain Rate",
        type: "real",
        defaultValue: "2.5",
      },
    ],
    scenarios: [
      {
        id: "standard_patrol",
        description:
          "Ten fully-charged drones start in the hangar. Sweep launch_rate and drain_rate to trade patrol coverage against battery wear.",
        scenarioParameters: [
          { type: "real", id: "launch_rate", default: 0.6 },
          { type: "real", id: "drain_rate", default: 2.5 },
        ],
        parameterOverrides: {
          launch_rate: "scenario.launch_rate",
          drain_rate: "scenario.drain_rate",
        },
        initialState: {
          type: "adhoc",
          content: {
            variables: [
              {
                name: "launch_rate",
                type: "real",
                expression: "0.6",
                exposed: true,
                optimize: null,
              },
              {
                name: "drain_rate",
                type: "real",
                expression: "2.5",
                exposed: true,
                optimize: null,
              },
            ],
            netParameters: [
              {
                parameterId: "launch_rate",
                expression: "scenario.launch_rate",
                optimize: null,
              },
              {
                parameterId: "drain_rate",
                expression: "scenario.drain_rate",
                optimize: null,
              },
            ],
            places: {
              Hangar: {
                kind: "coloured",
                variables: [],
                rows: [
                  {
                    kind: "fixed",
                    cells: [
                      {
                        expression: "100",
                        optimize: null,
                      },
                      {
                        expression: "0",
                        optimize: null,
                      },
                    ],
                  },
                  {
                    kind: "fixed",
                    cells: [
                      {
                        expression: "100",
                        optimize: null,
                      },
                      {
                        expression: "0",
                        optimize: null,
                      },
                    ],
                  },
                  {
                    kind: "fixed",
                    cells: [
                      {
                        expression: "100",
                        optimize: null,
                      },
                      {
                        expression: "0",
                        optimize: null,
                      },
                    ],
                  },
                  {
                    kind: "fixed",
                    cells: [
                      {
                        expression: "100",
                        optimize: null,
                      },
                      {
                        expression: "0",
                        optimize: null,
                      },
                    ],
                  },
                  {
                    kind: "fixed",
                    cells: [
                      {
                        expression: "100",
                        optimize: null,
                      },
                      {
                        expression: "0",
                        optimize: null,
                      },
                    ],
                  },
                  {
                    kind: "fixed",
                    cells: [
                      {
                        expression: "100",
                        optimize: null,
                      },
                      {
                        expression: "0",
                        optimize: null,
                      },
                    ],
                  },
                  {
                    kind: "fixed",
                    cells: [
                      {
                        expression: "100",
                        optimize: null,
                      },
                      {
                        expression: "0",
                        optimize: null,
                      },
                    ],
                  },
                  {
                    kind: "fixed",
                    cells: [
                      {
                        expression: "100",
                        optimize: null,
                      },
                      {
                        expression: "0",
                        optimize: null,
                      },
                    ],
                  },
                  {
                    kind: "fixed",
                    cells: [
                      {
                        expression: "100",
                        optimize: null,
                      },
                      {
                        expression: "0",
                        optimize: null,
                      },
                    ],
                  },
                  {
                    kind: "fixed",
                    cells: [
                      {
                        expression: "100",
                        optimize: null,
                      },
                      {
                        expression: "0",
                        optimize: null,
                      },
                    ],
                  },
                ],
                sharedColumns: {},
              },
              Airborne: {
                kind: "coloured",
                variables: [],
                rows: [],
                sharedColumns: {},
              },
            },
          },
        },
      },
    ],
  },
};
