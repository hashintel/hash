/** The models the stories of the expression editor open with. */
import type { PlaygroundRun } from "./playground";
import type { ExpressionModel } from "@hashintel/petrinaut-core";

/** An epidemic with a waiting room: places with counts and tokens, one parameter and a few metrics. */
export const epidemicModel: ExpressionModel = {
  places: [
    { name: "Susceptible", count: 990 },
    { name: "Infected", count: 10 },
    { name: "Recovered", count: 0 },
  ],
  parameters: [
    { variableName: "infection_rate", value: 0.4 },
    { variableName: "recovery_rate", value: 0.1 },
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
  parameters: [{ variableName: "target_wait", value: 15 }],
  metrics: [
    {
      name: "Desks",
      expression: '"Idle desks" + "Busy desks"',
    },
  ],
};

const countOf = (model: ExpressionModel, name: string): number =>
  model.places.find((place) => place.name === name)?.count ?? 0;

const valueOf = (model: ExpressionModel, name: string): number =>
  model.parameters.find((parameter) => parameter.variableName === name)
    ?.value ?? 0;

const duration = 100;
const stepsPerSample = 20;

/**
 * A run of the epidemic from the counts and the two rates of the model: the
 * mean-field equations, stepped to 100 time units and sampled at each unit.
 * It stands in for a simulation so that a constraint has a run to be judged on.
 */
export const simulateEpidemic = (model: ExpressionModel): PlaygroundRun => {
  let susceptible = countOf(model, "Susceptible");
  let infected = countOf(model, "Infected");
  let recovered = countOf(model, "Recovered");
  const population = Math.max(1, susceptible + infected + recovered);
  const infectionRate = valueOf(model, "infection_rate");
  const recoveryRate = valueOf(model, "recovery_rate");
  const step = 1 / stepsPerSample;
  const run: PlaygroundRun = {
    times: [],
    series: { Susceptible: [], Infected: [], Recovered: [] },
  };
  for (let time = 0; time <= duration; time += 1) {
    run.times.push(time);
    run.series.Susceptible!.push(susceptible);
    run.series.Infected!.push(infected);
    run.series.Recovered!.push(recovered);
    for (let index = 0; index < stepsPerSample; index += 1) {
      const infections =
        ((infectionRate * susceptible * infected) / population) * step;
      const recoveries = recoveryRate * infected * step;
      susceptible -= infections;
      infected += infections - recoveries;
      recovered += recoveries;
    }
  }
  return run;
};
