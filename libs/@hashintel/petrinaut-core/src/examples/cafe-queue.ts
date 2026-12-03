import { GRID_SIZE } from "../document/grid-size";

import type { SDCPN } from "../types/sdcpn";

/**
 * Café Queue — a stochastic service system: customers arrive, wait for a free
 * member of staff, get served, and leave.
 *
 * Arrive is a source transition that adds customers to Waiting at
 * `arrival_rate`; BeginService pairs one Waiting customer with one FreeStaff
 * member (moving the pair into Serving) at `begin_rate`; FinishService moves a
 * Serving customer to Served and returns the staff member to FreeStaff at
 * `service_rate`. FreeStaff + Serving is conserved (the staff pool), so the
 * tension between `arrival_rate` and the two service rates decides whether the
 * Waiting queue drains or grows — sweeping the service parameters against the
 * arrival rate is the point of the model.
 *
 * GPU-ready as shipped: every place is uncoloured (so no capacities are
 * needed), no code touches strings, and there are no expression metrics — the
 * place token counts are the observables.
 *
 * Bounded for the default rates: at `arrival_rate` 1.2 and `begin_rate` 0.4,
 * Waiting drifts up at ≈0.8 customers/s from 12, reaching ≈108 at t = 120;
 * Served accumulates at the ≤0.4/s service throughput to ≈48; FreeStaff and
 * Serving never exceed the staff pool of 3. Every count therefore stays well
 * below 200 for maxTime up to 120 at dt 0.1.
 */
export const cafeQueue: { title: string; petriNetDefinition: SDCPN } = {
  title: "Café Queue",
  petriNetDefinition: {
    description:
      "Stochastic café service: customers arrive at a fixed rate, wait for a free member of staff, are served, and leave. The staff pool (FreeStaff plus Serving) is conserved, so whether the Waiting queue drains or grows depends on the arrival rate against the two service rates.",
    places: [
      {
        id: "Waiting",
        description:
          "Customers queued for service. Arrive feeds it and BeginService drains it, so it grows whenever arrivals outpace the staff.",
        colorId: null,
        dynamicsEnabled: false,
        showAsInitialState: true,
        x: -20 * GRID_SIZE,
        y: 8 * GRID_SIZE,
      },
      {
        id: "FreeStaff",
        description:
          "Staff members free to take the next customer. FreeStaff plus Serving is the fixed staff pool.",
        colorId: null,
        dynamicsEnabled: false,
        showAsInitialState: true,
        x: -12 * GRID_SIZE,
        y: 20 * GRID_SIZE,
      },
      {
        id: "Serving",
        description:
          "Customer and staff pairs at the counter mid-service; each completes at the service rate.",
        colorId: null,
        dynamicsEnabled: false,
        x: 4 * GRID_SIZE,
        y: 8 * GRID_SIZE,
      },
      {
        id: "Served",
        description:
          "Customers who have been served and left: a cumulative count of throughput.",
        colorId: null,
        dynamicsEnabled: false,
        x: 26 * GRID_SIZE,
        y: 8 * GRID_SIZE,
      },
    ],
    transitions: [
      {
        id: "Arrive",
        description:
          "Source transition with no inputs: adds one customer to Waiting at arrival_rate regardless of the queue's state.",
        inputArcs: [],
        outputArcs: [
          {
            placeId: "Waiting",
            weight: 1,
          },
        ],
        lambdaType: "stochastic",
        lambdaCode: `// Customers walk in at the configured arrival rate. The transition has no
// input arcs, so it is a source: it is always enabled and feeds Waiting.

return parameters.arrival_rate;`,
        transitionKernelCode: `// Add one customer to the queue. Places are untyped, so tokens carry no
// attributes.

return {
  Waiting: [{}],
};`,
        x: -28 * GRID_SIZE,
        y: 8 * GRID_SIZE,
      },
      {
        id: "BeginService",
        description:
          "Pairs one Waiting customer with one FreeStaff member and moves them into Serving at begin_rate; stalls when either is empty.",
        inputArcs: [
          {
            placeId: "Waiting",
            weight: 1,
            type: "standard",
          },
          {
            placeId: "FreeStaff",
            weight: 1,
            type: "standard",
          },
        ],
        outputArcs: [
          {
            placeId: "Serving",
            weight: 1,
          },
        ],
        lambdaType: "stochastic",
        lambdaCode: `// Service begins at the configured rate whenever a Waiting customer and a
// FreeStaff member are both present (the two standard input arcs).

return parameters.begin_rate;`,
        transitionKernelCode: `// Consumes 1 Waiting + 1 FreeStaff and produces 1 Serving: the customer and
// the staff member are now occupied together at the counter.

return {
  Serving: [{}],
};`,
        x: -6 * GRID_SIZE,
        y: 14 * GRID_SIZE,
      },
      {
        id: "FinishService",
        description:
          "A service in progress completes at service_rate: the customer moves to Served and the staff member returns to FreeStaff.",
        inputArcs: [
          {
            placeId: "Serving",
            weight: 1,
            type: "standard",
          },
        ],
        outputArcs: [
          {
            placeId: "Served",
            weight: 1,
          },
          {
            placeId: "FreeStaff",
            weight: 1,
          },
        ],
        lambdaType: "stochastic",
        lambdaCode: `// Each service in progress completes at the configured service rate.

return parameters.service_rate;`,
        transitionKernelCode: `// The customer leaves with their coffee (Served) and the staff member
// returns to the pool (FreeStaff), keeping FreeStaff + Serving constant.

return {
  Served: [{}],
  FreeStaff: [{}],
};`,
        x: 14 * GRID_SIZE,
        y: 14 * GRID_SIZE,
      },
    ],
    types: [],
    differentialEquations: [],
    parameters: [
      {
        id: "arrival_rate",
        name: "Arrival Rate",
        type: "real",
        defaultValue: "1.2",
      },
      {
        id: "begin_rate",
        name: "Begin Service Rate",
        type: "real",
        defaultValue: "0.4",
      },
      {
        id: "service_rate",
        name: "Service Rate",
        type: "real",
        defaultValue: "0.5",
      },
    ],
    scenarios: [
      {
        id: "morning_rush",
        description:
          "A backlog of 12 customers hits 3 staff at the default rates. Sweep arrival_rate against service_rate to find where the queue stops growing.",
        scenarioParameters: [
          { type: "real", id: "arrival_rate", default: 1.2 },
          { type: "real", id: "service_rate", default: 0.5 },
        ],
        parameterOverrides: {
          arrival_rate: "scenario.arrival_rate",
          service_rate: "scenario.service_rate",
        },
        initialState: {
          type: "adhoc",
          content: {
            variables: [
              {
                name: "arrival_rate",
                type: "real",
                expression: "1.2",
                exposed: true,
                optimize: null,
              },
              {
                name: "service_rate",
                type: "real",
                expression: "0.5",
                exposed: true,
                optimize: null,
              },
            ],
            netParameters: [
              {
                parameterId: "arrival_rate",
                expression: "scenario.arrival_rate",
                optimize: null,
              },
              {
                parameterId: "service_rate",
                expression: "scenario.service_rate",
                optimize: null,
              },
            ],
            places: {
              Waiting: {
                kind: "uncoloured",
                count: {
                  expression: "12",
                  optimize: null,
                },
              },
              FreeStaff: {
                kind: "uncoloured",
                count: {
                  expression: "3",
                  optimize: null,
                },
              },
              Serving: {
                kind: "uncoloured",
                count: {
                  expression: "0",
                  optimize: null,
                },
              },
              Served: {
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
  },
};
