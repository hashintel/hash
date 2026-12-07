import { GRID_SIZE } from "../document/grid-size";

import type { SDCPN } from "../types/sdcpn";

/**
 * Vaccination campaign — an SIR wave with two policy levers and a cost account,
 * built as the model to optimize.
 *
 * Susceptible, Infected, Recovered and Vaccinated are plain counts. Infection
 * (`S + I -> 2I`) fires at `infection_rate` scaled down by the two levers:
 * `contact_reduction` (distancing) and `vaccine_efficacy × vaccination_coverage`
 * (the share of contacts that land on a protected person). Recovery moves
 * Infected to Recovered at `recovery_rate`. The wave persists for the whole
 * horizon while the scaled infection rate exceeds the recovery rate and dies
 * out below it, so the case count bends sharply around that threshold.
 *
 * The `WinterWave` scenario seeds `Vaccinated` from `vaccination_coverage` and
 * exposes both levers as scenario parameters. The `TotalCost` metric charges
 * every case at `case_cost` and each lever at a price quadratic in its
 * intensity (`campaign_cost` and `distancing_cost`, per head at full
 * intensity), so both levers have diminishing returns against a rising price
 * and the minimum lies inside the domain rather than on a bound: a shallow
 * valley along the epidemic threshold with its floor near a coverage of 0.45
 * and a contact reduction of 0.4 for the default costs, at about 960 against
 * 1,280–2,220 in the corners over a 60-day horizon.
 *
 * GPU-ready as shipped: uncoloured places, rates that read only parameters,
 * and place counts as the experiment observables.
 */
export const vaccinationCampaign: { title: string; petriNetDefinition: SDCPN } =
  {
    title: "Vaccination Campaign",
    petriNetDefinition: {
      places: [
        {
          id: "Susceptible",
          colorId: null,
          dynamicsEnabled: false,
          showAsInitialState: true,
          x: -29 * GRID_SIZE,
          y: 10 * GRID_SIZE,
        },
        {
          id: "Infected",
          colorId: null,
          dynamicsEnabled: false,
          showAsInitialState: true,
          x: -13 * GRID_SIZE,
          y: 19 * GRID_SIZE,
        },
        {
          id: "Recovered",
          colorId: null,
          dynamicsEnabled: false,
          x: 25 * GRID_SIZE,
          y: 13 * GRID_SIZE,
        },
        {
          id: "Vaccinated",
          colorId: null,
          dynamicsEnabled: false,
          showAsInitialState: true,
          x: -29 * GRID_SIZE,
          y: -4 * GRID_SIZE,
        },
      ],
      transitions: [
        {
          id: "Infection",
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
          lambdaCode: `// Infectious contacts per day, cut by distancing and by the share of
// contacts that land on a protected (vaccinated and immune) person.
const distancing = 1 - parameters.contact_reduction;
const protection = 1 - parameters.vaccine_efficacy * parameters.vaccination_coverage;
return parameters.infection_rate * distancing * protection;`,
          transitionKernelCode: `// Consumes 1 Susceptible + 1 Infected and produces 2 Infected (the output
// arc has weight 2): the susceptible has become newly infected.
return {
  Infected: [{}, {}],
};`,
          x: -10 * GRID_SIZE,
          y: 5 * GRID_SIZE,
        },
        {
          id: "Recovery",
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
          lambdaCode: `// Recoveries per day. The wave dies out once the scaled infection rate
// falls below this rate, and persists for the whole horizon above it.
return parameters.recovery_rate;`,
          transitionKernelCode: `// Move one Infected to Recovered (1-to-1).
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
          defaultValue: "2",
        },
        {
          id: "vaccine_efficacy",
          name: "Vaccine Efficacy",
          type: "real",
          defaultValue: "0.9",
        },
        {
          id: "vaccination_coverage",
          name: "Vaccination Coverage",
          type: "real",
          defaultValue: "0",
        },
        {
          id: "contact_reduction",
          name: "Contact Reduction",
          type: "real",
          defaultValue: "0",
        },
        {
          id: "case_cost",
          name: "Cost per Case",
          type: "real",
          defaultValue: "10",
        },
        {
          id: "campaign_cost",
          name: "Campaign Cost per Head at Full Coverage",
          type: "real",
          defaultValue: "1.2",
        },
        {
          id: "distancing_cost",
          name: "Distancing Cost per Head at Full Reduction",
          type: "real",
          defaultValue: "1.6",
        },
      ],
      scenarios: [
        {
          id: "WinterWave",
          description:
            "A town of 1,000 seeded with 20 cases. Vaccination coverage is set before the wave and contact reduction holds for its whole run; optimize both against Total cost to find the cheapest mix.",
          scenarioParameters: [
            { type: "integer", id: "population", default: 1000 },
            { type: "integer", id: "initial_infected", default: 20 },
            { type: "ratio", id: "vaccination_coverage", default: 0.3 },
            { type: "ratio", id: "contact_reduction", default: 0.2 },
          ],
          parameterOverrides: {
            vaccination_coverage: "scenario.vaccination_coverage",
            contact_reduction: "scenario.contact_reduction",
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
                  name: "initial_infected",
                  type: "integer",
                  expression: "20",
                  exposed: true,
                  optimize: null,
                },
                {
                  name: "vaccination_coverage",
                  type: "ratio",
                  expression: "0.3",
                  exposed: true,
                  optimize: null,
                },
                {
                  name: "contact_reduction",
                  type: "ratio",
                  expression: "0.2",
                  exposed: true,
                  optimize: null,
                },
              ],
              netParameters: [
                {
                  parameterId: "vaccination_coverage",
                  expression: "scenario.vaccination_coverage",
                  optimize: null,
                },
                {
                  parameterId: "contact_reduction",
                  expression: "scenario.contact_reduction",
                  optimize: null,
                },
              ],
              places: {
                Susceptible: {
                  kind: "uncoloured",
                  count: {
                    expression:
                      "scenario.population - scenario.initial_infected - Math.round((scenario.population - scenario.initial_infected) * scenario.vaccination_coverage)",
                    optimize: null,
                  },
                },
                Infected: {
                  kind: "uncoloured",
                  count: {
                    expression: "scenario.initial_infected",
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
                Vaccinated: {
                  kind: "uncoloured",
                  count: {
                    expression:
                      "Math.round((scenario.population - scenario.initial_infected) * scenario.vaccination_coverage)",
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
          id: "TotalCost",
          description:
            "Cases, the vaccination campaign and distancing priced together: the objective to minimize on the final state.",
          code: `const cases = state.places.Infected.count + state.places.Recovered.count;
const population =
  state.places.Susceptible.count + state.places.Vaccinated.count + cases;
const coverage = parameters.vaccination_coverage;
const reduction = parameters.contact_reduction;
return (
  cases * parameters.case_cost +
  coverage * coverage * parameters.campaign_cost * population +
  reduction * reduction * parameters.distancing_cost * population
);`,
        },
        {
          id: "InfectedCount",
          description:
            "People currently infected: the wave's curve, dying out or growing.",
          code: `return state.places.Infected.count;`,
        },
        {
          id: "AttackRate",
          description: "Share of the population infected so far.",
          code: `const cases = state.places.Infected.count + state.places.Recovered.count;
const population =
  state.places.Susceptible.count + state.places.Vaccinated.count + cases;
return population === 0 ? 0 : cases / population;`,
        },
      ],
    },
  };
