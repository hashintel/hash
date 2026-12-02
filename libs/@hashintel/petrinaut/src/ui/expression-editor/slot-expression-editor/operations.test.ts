import { describe, expect, it } from "vitest";

import {
  analyzeExpression,
  type ExpressionModel,
  type ExpressionNode,
} from "@hashintel/petrinaut-core";

import {
  addArgumentAfter,
  addOperator,
  holesOf,
  nodeAt,
  openHole,
  removeNode,
  writtenAt,
} from "./operations";

const model: ExpressionModel = {
  places: [
    { name: "Infected", count: 10 },
    {
      name: "Queue",
      attributes: [{ name: "wait", type: "number" }],
      tokens: [{ wait: 4 }],
    },
  ],
  parameters: [{ variableName: "rate", value: 1.5 }],
  metrics: [],
};

const analyze = (text: string) =>
  analyzeExpression(text, model, { kind: "constraint" });

/** The node of a tree that is written as `part` in `text`. */
const nodeIn = (tree: ExpressionNode, text: string, part: string) => {
  const from = text.indexOf(part);
  return nodeAt(tree, { from, to: from + part.length })!;
};

const nodeOf = (text: string, part: string) =>
  nodeIn(analyze(text).tree!, text, part);

const removed = (text: string, part: string) => {
  const tree = analyze(text).tree!;
  return removeNode(text, tree, nodeIn(tree, text, part));
};

describe("the edits of the slot editor", () => {
  it("removes the last argument with its comma, and leaves the place of any other empty", () => {
    expect(removed("EVENTUALLY(rate > 1, 0, 30)", "30")).toEqual({
      text: "EVENTUALLY(rate > 1, 0)",
      focus: { from: 21, to: 22 },
    });
    expect(removed("EVENTUALLY(rate > 1, 0, 30)", "rate > 1")).toEqual({
      text: "EVENTUALLY(, 0, 30)",
      focus: { from: 11, to: 11 },
    });
  });

  it("removes an operand with its operator", () => {
    expect(removed("Infected.count + rate * 2", "rate")).toEqual({
      text: "Infected.count + 2",
      focus: { from: 17, to: 18 },
    });
    expect(removed("rate", "rate").text).toBe("");
  });

  it("removes the list of a method with the method", () => {
    const fluent = analyzeExpression(
      "Queue.sum(.wait) + 1",
      model,
      { kind: "metric" },
      "fluent",
    );
    const list = nodeAt(fluent.tree!, { from: 0, to: 5 })!;
    expect(removeNode("Queue.sum(.wait) + 1", fluent.tree!, list).text).toBe(
      "1",
    );
  });

  it("opens an argument, and writes an operator around what it would take apart", () => {
    const call = "MAX(rate, 1)";
    expect(addArgumentAfter(call, nodeOf(call, "rate"))).toEqual({
      text: "MAX(rate, , 1)",
      focus: { from: 10, to: 10 },
    });
    const sum = "rate + 1";
    expect(addOperator(sum, nodeOf(sum, "rate + 1"), "*")).toEqual({
      text: "(rate + 1) * ",
      focus: { from: 13, to: 13 },
    });
    expect(addOperator(sum, nodeOf(sum, "rate"), "*").text).toBe("rate *  + 1");
  });

  it("draws an empty stretch at the place to fill it leads to", () => {
    const sum = "rate + 1";
    const { text, focus } = addOperator(sum, nodeOf(sum, "rate"), "*");
    expect(writtenAt(analyze(text), text, focus)).toEqual({ from: 8, to: 8 });
    expect(writtenAt(analyze(sum), sum, { from: 0, to: 4 })).toEqual({
      from: 0,
      to: 4,
    });
    expect(writtenAt(analyze(sum), sum, { from: 1, to: 3 })).toBeNull();
  });

  it("lists what is still to be written, by the name of its parameter", () => {
    const text = "ALWAYS(EVENTUALLY(), )";
    expect(
      holesOf(analyze(text)).map(({ at, name }) => ({ at, name })),
    ).toEqual([
      { at: 18, name: "condition" },
      { at: 21, name: "from" },
    ]);
    const [inner] = holesOf(analyze("UNTIL(rate > 1)"));
    expect(openHole("UNTIL(rate > 1)", inner!)).toEqual({
      text: "UNTIL(rate > 1, )",
      focus: { from: 16, to: 16 },
    });
  });
});
