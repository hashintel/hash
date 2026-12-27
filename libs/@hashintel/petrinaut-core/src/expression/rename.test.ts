import { describe, expect, it } from "vitest";

import { renameInExpression as renameInExpressionOfPackage } from "../index";
import { renameInExpression, type ExpressionRenames } from "./rename";

import type { ExpressionModel } from "./model";

const model: ExpressionModel = {
  places: [
    {
      name: "Queue",
      attributes: [
        { name: "wait", type: "number" },
        { name: "urgent", type: "boolean" },
      ],
    },
    { name: "Served", attributes: [{ name: "wait", type: "number" }] },
  ],
  parameters: [{ name: "rate", type: "number" }],
  metrics: [{ name: "Load", expression: "Queue / rate" }],
};

const renames: ExpressionRenames = {
  places: new Map([["Queue", "Waiting line"]]),
  parameters: new Map([["rate", "pace"]]),
  metrics: new Map([["Load", "Pressure"]]),
  attributes: new Map([["Queue", new Map([["wait", "delay"]])]]),
};

describe("renameInExpression", () => {
  it("writes each name as the name it takes, in quotes where it is more than one word", () => {
    expect(renameInExpression("Queue / rate + Load", model, renames)).toEqual({
      text: '"Waiting line" / pace + Pressure',
      count: 3,
    });
  });

  it("changes an attribute where it is read from the tokens of its place, through a filter too", () => {
    expect(
      renameInExpression(
        "SUM(FILTER(Queue, .urgent AND .wait > 1), .wait) + SUM(Served, .wait)",
        model,
        renames,
      ),
    ).toEqual({
      text: 'SUM(FILTER("Waiting line", .urgent AND .delay > 1), .delay) + SUM(Served, .wait)',
      count: 3,
    });
  });

  it("leaves the rest of the text as written", () => {
    expect(
      renameInExpression("sum( Queue ,.wait )  >rate", model, renames),
    ).toEqual({ text: 'sum( "Waiting line" ,.delay )  >pace', count: 3 });
    expect(renameInExpression("Lod + wait", model, renames)).toEqual({
      text: "Lod + wait",
      count: 0,
    });
    expect(renameInExpression("   ", model, renames)).toEqual({
      text: "   ",
      count: 0,
    });
  });

  it("is given by the entry of the package, with the rest of the layer", () => {
    expect(renameInExpressionOfPackage).toBe(renameInExpression);
  });
});
