import { GRID_SIZE } from "../document/grid-size";

import type { SDCPN } from "../types/sdcpn";

/**
 * Bakery Counter: a small stochastic net with constraints to follow on a run.
 *
 * Bake adds a loaf to Shelf at `bake_rate`, Arrive adds a customer to Queue
 * at `arrival_rate`, and Sell takes one of each into Sold at `sell_rate`.
 * Every place starts empty, so a run needs no scenario.
 *
 * Baking is a little faster than arrivals, so Shelf fills slowly while Queue
 * comes and goes. On most runs of a minute some constraints hold and others
 * fail: the shelf overfills sooner or later, a slow stretch at the oven makes
 * a customer wait, and the tenth loaf is always sold.
 *
 * The constraints cover the forms a run judges: `ALWAYS` and `EVENTUALLY`
 * over the run, each with a window, one inside the other, and a constraint
 * that reads a metric.
 */
export const bakeryCounter: { title: string; petriNetDefinition: SDCPN } = {
  title: "Bakery Counter",
  petriNetDefinition: {
    description:
      "A bakery counter. Loaves are baked onto a shelf, customers arrive and queue, and a sale takes one loaf and one customer. Baking is a little faster than arrivals, so the shelf slowly fills while the queue comes and goes. The constraints say what a good day looks like, and a simulation judges each of them as it runs.",
    places: [
      {
        id: "place__shelf",
        name: "Shelf",
        description: "Loaves ready to sell.",
        colorId: null,
        dynamicsEnabled: false,
        showAsInitialState: true,
        x: -8 * GRID_SIZE,
        y: -8 * GRID_SIZE,
      },
      {
        id: "place__queue",
        name: "Queue",
        description: "Customers waiting to be served.",
        colorId: null,
        dynamicsEnabled: false,
        showAsInitialState: true,
        x: -8 * GRID_SIZE,
        y: 8 * GRID_SIZE,
      },
      {
        id: "place__sold",
        name: "Sold",
        description: "Loaves sold so far.",
        colorId: null,
        dynamicsEnabled: false,
        showAsInitialState: true,
        x: 24 * GRID_SIZE,
        y: 0,
      },
    ],
    transitions: [
      {
        id: "transition__bake",
        name: "Bake",
        description: "A loaf comes out of the oven, at bake_rate.",
        inputArcs: [],
        outputArcs: [{ placeId: "place__shelf", weight: 1 }],
        lambdaType: "stochastic",
        lambdaCode: "return parameters.bake_rate;",
        transitionKernelCode: `return {
  Shelf: [{}],
};`,
        x: -24 * GRID_SIZE,
        y: -8 * GRID_SIZE,
      },
      {
        id: "transition__arrive",
        name: "Arrive",
        description: "A customer joins the queue, at arrival_rate.",
        inputArcs: [],
        outputArcs: [{ placeId: "place__queue", weight: 1 }],
        lambdaType: "stochastic",
        lambdaCode: "return parameters.arrival_rate;",
        transitionKernelCode: `return {
  Queue: [{}],
};`,
        x: -24 * GRID_SIZE,
        y: 8 * GRID_SIZE,
      },
      {
        id: "transition__sell",
        name: "Sell",
        description:
          "One customer buys one loaf, at sell_rate while there is a loaf and a customer.",
        inputArcs: [
          { placeId: "place__shelf", weight: 1, type: "standard" },
          { placeId: "place__queue", weight: 1, type: "standard" },
        ],
        outputArcs: [{ placeId: "place__sold", weight: 1 }],
        lambdaType: "stochastic",
        lambdaCode: "return parameters.sell_rate;",
        transitionKernelCode: `return {
  Sold: [{}],
};`,
        x: 8 * GRID_SIZE,
        y: 0,
      },
    ],
    types: [],
    differentialEquations: [],
    parameters: [
      {
        id: "param__bake_rate",
        name: "bake_rate",
        title: "Bake rate",
        type: "real",
        defaultValue: "1",
      },
      {
        id: "param__arrival_rate",
        name: "arrival_rate",
        title: "Arrival rate",
        type: "real",
        defaultValue: "0.9",
      },
      {
        id: "param__sell_rate",
        name: "sell_rate",
        title: "Sell rate",
        type: "real",
        defaultValue: "4",
      },
    ],
    // Each metric is written as an expression. Its code is the expression in
    // a comment and, below it, what the editor writes for it.
    metrics: [
      {
        id: "metric__service_level",
        name: "ServiceLevel",
        title: "Service level",
        description:
          "The share of customers so far who have been served. It is 1 before the first customer.",
        code: `// expression: RATIO(Sold, Sold + Queue, 1)
return ((state.places["Sold"].count + state.places["Queue"].count) === 0 ? 1 : state.places["Sold"].count / (state.places["Sold"].count + state.places["Queue"].count));`,
      },
      {
        id: "metric__shelf_room",
        name: "ShelfRoom",
        title: "Shelf room",
        description:
          "How many more loaves the shelf takes before it is over 6. Below zero, ShelfHasRoom has failed.",
        code: `// expression: 6 - Shelf
return (6 - state.places["Shelf"].count);`,
      },
    ],
    constraints: [
      {
        id: "constraint__shelf_has_room",
        name: "ShelfHasRoom",
        title: "The shelf has room",
        description: "The shelf never holds more than 6 loaves.",
        expression: "ALWAYS(Shelf <= 6)",
      },
      {
        id: "constraint__queue_stays_short",
        name: "QueueStaysShort",
        title: "The queue stays short",
        description: "There are never more than 3 customers waiting.",
        expression: "ALWAYS(Queue <= 3)",
      },
      {
        id: "constraint__nobody_waits_long",
        name: "NobodyWaitsLong",
        title: "Nobody waits long",
        description:
          "From any instant, the queue is empty at some point within the next 4 time units.",
        expression: "ALWAYS(EVENTUALLY[0, 4](Queue = 0))",
      },
      {
        id: "constraint__bread_within_two",
        name: "BreadWithinTwo",
        title: "Bread within two",
        description:
          "Whenever a customer is waiting, there is a loaf on the shelf at some point within the next 2 time units.",
        expression: "ALWAYS(Queue = 0 or EVENTUALLY[0, 2](Shelf > 0))",
      },
      {
        id: "constraint__ten_sold",
        name: "TenSold",
        title: "Ten loaves sold",
        description: "The bakery sells its tenth loaf at some point.",
        expression: "EVENTUALLY(Sold >= 10)",
      },
      {
        id: "constraint__five_sold_by_ten",
        name: "FiveSoldByTen",
        title: "Five sold by time 10",
        description: "Five loaves are sold within the first 10 time units.",
        expression: "EVENTUALLY[0, 10](Sold >= 5)",
      },
      {
        id: "constraint__service_level_holds",
        name: "ServiceLevelHolds",
        title: "The service level holds",
        description:
          "From time 10 to time 40, at least three customers in four have been served.",
        expression: "ALWAYS[10, 40](ServiceLevel >= 0.75)",
      },
    ],
  },
};
