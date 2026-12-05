import { GRID_SIZE } from "../document/grid-size";

import type { SDCPN } from "../types/sdcpn";

/**
 * Susceptible-Infected-Recovered (SIR) compartmental epidemic model, expressed
 * as a stochastic Petri net.
 *
 * The Infection transition consumes one Susceptible and one Infected and
 * produces two Infected tokens (arc weight 2), reproducing the mass-action
 * `S + I -> 2I` dynamics; Recovery moves Infected to Recovered. Firing rates are
 * driven by the `infection_rate` and `recovery_rate` global parameters, so the
 * basic reproduction number can be explored by changing parameters alone.
 *
 * This is the simplest built-in example and a good introduction to stochastic
 * firing and global parameters. See `docs/examples.md` for suggested initial
 * state and walkthrough.
 */
export const sirModel: { title: string; petriNetDefinition: SDCPN } = {
  title: "SIR Epidemic Model",
  petriNetDefinition: {
    description:
      "Susceptible-Infected-Recovered (SIR) compartmental epidemic model as a stochastic Petri net. Infection follows mass-action S + I -> 2I dynamics; the infection and recovery rates are global parameters, so R0 can be explored by changing parameters alone.",
    places: [
      {
        id: "Susceptible",
        description:
          "Individuals who have not yet caught the disease and can be infected by contact with an infected individual.",
        colorId: null,
        dynamicsEnabled: false,
        showAsInitialState: true,
        x: -29 * GRID_SIZE,
        y: 10 * GRID_SIZE,
      },
      {
        id: "Infected",
        description:
          "Individuals currently carrying the disease and able to transmit it to susceptible contacts.",
        colorId: null,
        dynamicsEnabled: false,
        showAsInitialState: true,
        x: -13 * GRID_SIZE,
        y: 19 * GRID_SIZE,
      },
      {
        id: "Recovered",
        description:
          "Individuals who have recovered and are immune; they never return to the susceptible or infected pools.",
        colorId: null,
        dynamicsEnabled: false,
        x: 25 * GRID_SIZE,
        y: 13 * GRID_SIZE,
      },
    ],
    transitions: [
      {
        id: "Infection",
        description:
          "Contact between a susceptible and an infected individual infects the susceptible: consumes one of each and produces two infected (S + I -> 2I), firing at the infection_rate parameter.",
        inputArcs: [
          {
            placeId: "Susceptible",
            weight: 1,
            type: "standard",
          },
          {
            placeId: "Infected",
            weight: 1,
            type: "standard",
          },
        ],
        outputArcs: [
          {
            placeId: "Infected",
            weight: 2,
          },
        ],
        lambdaType: "stochastic",
        lambdaCode: `// Mass-action infection: fires at the configured infection rate whenever a
// Susceptible and an Infected are both present (the two standard input arcs).
return parameters.infection_rate;`,
        transitionKernelCode: `// Consumes 1 Susceptible + 1 Infected and produces 2 Infected (the output
// arc has weight 2), encoding the S + I -> 2I reaction: the susceptible has
// become newly infected. Places are untyped, so tokens carry no attributes.
return {
  Infected: [{}, {}],
};`,
        x: -10 * GRID_SIZE,
        y: 5 * GRID_SIZE,
      },
      {
        id: "Recovery",
        description:
          "An infected individual recovers and becomes immune, moving to Recovered at the recovery_rate parameter.",
        inputArcs: [
          {
            placeId: "Infected",
            weight: 1,
            type: "standard",
          },
        ],
        outputArcs: [
          {
            placeId: "Recovered",
            weight: 1,
          },
        ],
        lambdaType: "stochastic",
        lambdaCode: `// Each Infected recovers at the configured recovery rate. The ratio of
// infection_rate to recovery_rate sets the basic reproduction number R0.
return parameters.recovery_rate;`,
        transitionKernelCode: `// Move one Infected to Recovered (1-to-1). Recovered individuals are immune,
// so they never re-enter the Susceptible or Infected places.
return {
  Recovered: [{}],
};`,
        x: 6 * GRID_SIZE,
        y: 16 * GRID_SIZE,
      },
    ],
    types: [],
    differentialEquations: [],
    parameters: [
      {
        id: "infection_rate",
        name: "Infection Rate",
        type: "real",
        defaultValue: "3",
      },
      {
        id: "recovery_rate",
        name: "Recovery Rate",
        type: "real",
        defaultValue: "1",
      },
    ],
    scenarios: [
      {
        id: "seasonal_flu",
        description:
          "Moderate outbreak with R₀ ≈ 1.5. Models a typical seasonal influenza wave in a small community.",
        scenarioParameters: [
          { type: "integer", id: "population", default: 1000 },
          { type: "ratio", id: "infected_ratio", default: 0.01 },
        ],
        parameterOverrides: {
          infection_rate: "1.5",
          recovery_rate: "0.8",
        },
        initialState: {
          type: "adhoc",
          content: {
            variables: [
              {
                name: "population",
                type: "integer",
                expression: "1000",
                exposed: true,
                optimize: null,
              },
              {
                name: "infected_ratio",
                type: "ratio",
                expression: "0.01",
                exposed: true,
                optimize: null,
              },
            ],
            netParameters: [
              {
                parameterId: "infection_rate",
                expression: "1.5",
                optimize: null,
              },
              {
                parameterId: "recovery_rate",
                expression: "0.8",
                optimize: null,
              },
            ],
            places: {
              Susceptible: {
                kind: "uncoloured",
                count: {
                  expression:
                    "scenario.population * (1 - scenario.infected_ratio)",
                  optimize: null,
                },
              },
              Infected: {
                kind: "uncoloured",
                count: {
                  expression: "scenario.population * scenario.infected_ratio",
                  optimize: null,
                },
              },
              Recovered: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
            },
          },
        },
      },
      {
        id: "high_virulence_outbreak",
        description:
          "Aggressive pathogen with R₀ ≈ 6 and slow recovery, modelling rapid spread before interventions.",
        scenarioParameters: [
          { type: "integer", id: "population", default: 10000 },
          { type: "ratio", id: "infected_ratio", default: 0.0001 },
        ],
        parameterOverrides: {
          infection_rate: "6",
          recovery_rate: "0.5",
        },
        initialState: {
          type: "adhoc",
          content: {
            variables: [
              {
                name: "population",
                type: "integer",
                expression: "10000",
                exposed: true,
                optimize: null,
              },
              {
                name: "infected_ratio",
                type: "ratio",
                expression: "0.0001",
                exposed: true,
                optimize: null,
              },
            ],
            netParameters: [
              {
                parameterId: "infection_rate",
                expression: "6",
                optimize: null,
              },
              {
                parameterId: "recovery_rate",
                expression: "0.5",
                optimize: null,
              },
            ],
            places: {
              Susceptible: {
                kind: "uncoloured",
                count: {
                  expression:
                    "scenario.population * (1 - scenario.infected_ratio)",
                  optimize: null,
                },
              },
              Infected: {
                kind: "uncoloured",
                count: {
                  expression: "scenario.population * scenario.infected_ratio",
                  optimize: null,
                },
              },
              Recovered: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
            },
          },
        },
      },
      {
        id: "contained_outbreak",
        description:
          "Sub-threshold spread with R₀ < 1 (recovery outpaces infection), so the outbreak fizzles out instead of taking off.",
        scenarioParameters: [
          { type: "integer", id: "population", default: 1000 },
          { type: "ratio", id: "infected_ratio", default: 0.05 },
        ],
        parameterOverrides: {
          infection_rate: "0.6",
          recovery_rate: "1.2",
        },
        initialState: {
          type: "adhoc",
          content: {
            variables: [
              {
                name: "population",
                type: "integer",
                expression: "1000",
                exposed: true,
                optimize: null,
              },
              {
                name: "infected_ratio",
                type: "ratio",
                expression: "0.05",
                exposed: true,
                optimize: null,
              },
            ],
            netParameters: [
              {
                parameterId: "infection_rate",
                expression: "0.6",
                optimize: null,
              },
              {
                parameterId: "recovery_rate",
                expression: "1.2",
                optimize: null,
              },
            ],
            places: {
              Susceptible: {
                kind: "uncoloured",
                count: {
                  expression:
                    "scenario.population * (1 - scenario.infected_ratio)",
                  optimize: null,
                },
              },
              Infected: {
                kind: "uncoloured",
                count: {
                  expression: "scenario.population * scenario.infected_ratio",
                  optimize: null,
                },
              },
              Recovered: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
            },
          },
        },
      },
      {
        id: "pandemic_wave",
        description:
          "A large, mostly-susceptible population seeded with a few cases and R₀ ≈ 5 — useful for watching the classic epidemic curve build and burn out at scale.",
        scenarioParameters: [
          { type: "integer", id: "population", default: 100000 },
          { type: "ratio", id: "infected_ratio", default: 0.00005 },
        ],
        parameterOverrides: {
          infection_rate: "2.5",
          recovery_rate: "0.5",
        },
        initialState: {
          type: "adhoc",
          content: {
            variables: [
              {
                name: "population",
                type: "integer",
                expression: "100000",
                exposed: true,
                optimize: null,
              },
              {
                name: "infected_ratio",
                type: "ratio",
                expression: "0.00005",
                exposed: true,
                optimize: null,
              },
            ],
            netParameters: [
              {
                parameterId: "infection_rate",
                expression: "2.5",
                optimize: null,
              },
              {
                parameterId: "recovery_rate",
                expression: "0.5",
                optimize: null,
              },
            ],
            places: {
              Susceptible: {
                kind: "uncoloured",
                count: {
                  expression:
                    "scenario.population * (1 - scenario.infected_ratio)",
                  optimize: null,
                },
              },
              Infected: {
                kind: "uncoloured",
                count: {
                  expression: "scenario.population * scenario.infected_ratio",
                  optimize: null,
                },
              },
              Recovered: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
            },
          },
        },
      },
    ],
    metrics: [
      {
        id: "infected_fraction",
        description: "Share of the population currently infected.",
        code: `const s = state.places.Susceptible.count;
const i = state.places.Infected.count;
const r = state.places.Recovered.count;
const total = s + i + r;
return total === 0 ? 0 : i / total;`,
      },
    ],
  },
};
