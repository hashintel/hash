/** The models the stories of the expression editor open with. */
import type { ExpressionModel } from "@hashintel/petrinaut-core";

/** An epidemic with a waiting room: places with counts and tokens, one parameter and a few metrics. */
export const epidemicModel: ExpressionModel = {
  places: [
    { name: "Susceptible", count: 990 },
    { name: "Infected", count: 10 },
    { name: "Recovered", count: 0 },
  ],
  parameters: [
    { name: "infection_rate", type: "number", value: 0.4 },
    { name: "recovery_rate", type: "number", value: 0.1 },
  ],
  metrics: [
    {
      name: "Population",
      expression: "Susceptible + Infected + Recovered",
    },
    {
      name: "Infected share",
      expression: "RATIO(Infected, Population)",
    },
    { name: "Legacy", expression: null },
  ],
};

/** A service desk: the tokens of its queue carry how long they have waited. */
export const serviceModel: ExpressionModel = {
  places: [
    {
      name: "Queue",
      attributes: [
        { name: "wait", type: "number" },
        { name: "priority", type: "number" },
        { name: "urgent", type: "boolean" },
      ],
      tokens: [
        { wait: 4, priority: 1, urgent: false },
        { wait: 12, priority: 2, urgent: true },
        { wait: 30, priority: 2, urgent: false },
        { wait: 8, priority: 3, urgent: true },
        { wait: 21, priority: 1, urgent: false },
        { wait: 2, priority: 1, urgent: false },
      ],
    },
    {
      name: "Served today",
      attributes: [{ name: "wait", type: "number" }],
      tokens: [{ wait: 6 }, { wait: 14 }, { wait: 9 }],
    },
    { name: "Idle desks", count: 2 },
    { name: "Busy desks", count: 3 },
  ],
  parameters: [{ name: "target_wait", type: "number", value: 15 }],
  metrics: [
    {
      name: "Desks",
      expression: '"Idle desks" + "Busy desks"',
    },
  ],
};
