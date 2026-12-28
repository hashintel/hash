import { describe, expect, it } from "vitest";

import { actionStep, flowWith } from "../shared/step-fixtures";
import {
  getFlowGraph,
  getStepNodeId,
  getTriggerNodeId,
  startNodeId,
} from "./flow-graph";
import { collapsedForEachSize } from "./sizes";

import type { ForEachLayout, TriggerCard } from "./flow-graph";
import type { StepDefinition } from "@local/hash-isomorphic-utils/flows/types";

const graphOf = (
  steps: StepDefinition<string>[],
  forEachLayouts = new Map<string, ForEachLayout>(),
  collapsedStepIds = new Set<string>(),
  triggers: TriggerCard[] = [],
) =>
  getFlowGraph({
    flowDefinition: flowWith(steps),
    problemsByStepId: new Map(),
    forEachLayouts,
    collapsedStepIds,
    getItemName: () => "item",
    triggers,
  });

const linesOf = (graph: ReturnType<typeof graphOf>) =>
  graph.edges.map(({ source, target, data }) => ({
    source,
    target,
    kind: data?.kind,
  }));

describe("getFlowGraph", () => {
  it("draws a line from Start only to the top-level steps with nothing before them, by connection or data link", () => {
    const graph = graphOf([
      actionStep("first", { position: { x: 0, y: 0 } }),
      actionStep("connected", { runAfter: [{ stepId: "first" }] }),
      actionStep("fedByData", {
        inputs: {
          entities: {
            kind: "step-output",
            stepId: "first",
            outputName: "entities",
          },
        },
      }),
      actionStep("alone"),
    ]);

    expect(linesOf(graph)).toEqual([
      {
        source: getStepNodeId("first"),
        target: getStepNodeId("connected"),
        kind: "connection",
      },
      { source: startNodeId, target: getStepNodeId("first"), kind: "start" },
      { source: startNodeId, target: getStepNodeId("alone"), kind: "start" },
    ]);
    expect(
      graph.edges.find(({ data }) => data?.kind === "start"),
    ).toMatchObject({ deletable: false, selectable: false });
  });

  it("draws a for-each step as a box sized to the steps inside it, at their saved places, else their laid-out ones", () => {
    const steps: StepDefinition<string>[] = [
      actionStep("list", { position: { x: 0, y: 0 } }),
      {
        kind: "for-each",
        stepId: "forEach",
        description: "For each supplier",
        position: { x: 300, y: 0 },
        over: { kind: "step-output", stepId: "list", outputName: "entities" },
        steps: [
          actionStep("inner1", {
            inputs: { entity: { kind: "item" } },
          }),
          actionStep("inner2", {
            runAfter: [{ stepId: "inner1" }],
            position: { x: 300, y: 60 },
          }),
        ],
        collect: { stepId: "inner2", outputName: "entities", as: "results" },
      },
    ];
    const layouts = new Map([
      [
        "forEach",
        {
          size: { width: 500, height: 120 },
          positions: new Map([
            ["inner1", { x: 16, y: 40 }],
            ["inner2", { x: 280, y: 40 }],
          ]),
        },
      ],
    ]);
    const graph = graphOf(steps, layouts);

    const box = graph.nodes.find(({ id }) => id === getStepNodeId("forEach"));
    const inner2 = graph.nodes.find(({ id }) => id === getStepNodeId("inner2"));

    /* A card is 200 by 59, with 16 of padding to its right and below: `inner2` reaches furthest both ways. */
    expect(box).toMatchObject({
      type: "forEach",
      position: { x: 300, y: 0 },
      width: 300 + 200 + 16,
      height: 60 + 59 + 16,
    });
    expect(
      graph.nodes.find(({ id }) => id === getStepNodeId("inner1"))?.position,
    ).toEqual({ x: 16, y: 40 });
    /* Inside a box, a step is edited as any other, and can be dragged out of it to grow it. */
    expect(inner2).toEqual({
      id: getStepNodeId("inner2"),
      type: "step",
      parentId: getStepNodeId("forEach"),
      position: { x: 300, y: 60 },
      data: expect.objectContaining({ inner: true }),
    });
    /* A box is drawn before the steps inside it, as React Flow needs. */
    expect(graph.nodes.indexOf(box!)).toBeLessThan(
      graph.nodes.indexOf(inner2!),
    );

    expect(linesOf(graph)).toEqual([
      {
        source: getStepNodeId("inner1"),
        target: getStepNodeId("inner2"),
        kind: "connection",
      },
      /* The for-each step takes its list from `list`, so runs after it, and no line from Start goes to it. */
      { source: startNodeId, target: getStepNodeId("list"), kind: "start" },
    ]);

    /* Collapsed, the box is drawn alone at its collapsed size. */
    const collapsed = graphOf(steps, layouts, new Set(["forEach"]));

    expect(collapsed.nodes.map(({ id }) => id)).toEqual([
      startNodeId,
      getStepNodeId("list"),
      getStepNodeId("forEach"),
    ]);
    expect(collapsed.nodes[2]).toMatchObject(collapsedForEachSize);
    expect(linesOf(collapsed)).toEqual([
      { source: startNodeId, target: getStepNodeId("list"), kind: "start" },
    ]);
  });

  it("draws a step inside a box running after a step outside it, to the box when collapsed, and no line from Start to the box", () => {
    const steps: StepDefinition<string>[] = [
      actionStep("first", { position: { x: 0, y: 0 } }),
      {
        kind: "for-each",
        stepId: "forEach",
        description: "For each supplier",
        position: { x: 300, y: 0 },
        over: { kind: "flow-input", inputName: "suppliers" },
        steps: [actionStep("inner", { runAfter: [{ stepId: "first" }] })],
        collect: { stepId: "inner", outputName: "entities", as: "results" },
      },
    ];

    expect(linesOf(graphOf(steps))).toEqual([
      {
        source: getStepNodeId("first"),
        target: getStepNodeId("inner"),
        kind: "connection",
      },
      { source: startNodeId, target: getStepNodeId("first"), kind: "start" },
    ]);
    expect(linesOf(graphOf(steps, new Map(), new Set(["forEach"])))).toEqual([
      {
        source: getStepNodeId("first"),
        target: getStepNodeId("forEach"),
        kind: "inner",
      },
      { source: startNodeId, target: getStepNodeId("first"), kind: "start" },
    ]);
  });

  it("keeps the two review decisions fixed and connects the chosen path", () => {
    const graph = graphOf([
      actionStep("review", {
        actionDefinitionId: "askAPerson",
        pathNames: { approved: "Rejected", rejected: "Approved" },
      }),
      actionStep("followUp", {
        runAfter: [{ stepId: "review", outputName: "rejected" }],
      }),
    ]);

    expect(
      graph.nodes.find(({ id }) => id === getStepNodeId("review"))?.data,
    ).toMatchObject({
      paths: [
        { outputName: "approved", name: "Approved", connected: false },
        { outputName: "rejected", name: "Rejected", connected: true },
      ],
    });
  });

  it("draws a line from the port of the path a step follows, also into a collapsed box that follows another path", () => {
    const steps: StepDefinition<string>[] = [
      actionStep("check", {
        actionDefinitionId: "if",
        pathNames: { true: "Over budget", false: "Ignored" },
      }),
      {
        kind: "for-each",
        stepId: "forEach",
        description: "",
        runAfter: [{ stepId: "check", outputName: "true" }],
        over: { kind: "flow-input", inputName: "suppliers" },
        steps: [
          actionStep("inner", {
            runAfter: [{ stepId: "check", outputName: "false" }],
          }),
        ],
        collect: { stepId: "inner", outputName: "entities", as: "results" },
      },
    ];

    const graph = graphOf(steps, new Map(), new Set(["forEach"]));

    expect(
      graph.edges
        .filter(({ data }) => data?.kind !== "start")
        .map(({ source, sourceHandle, target, data }) => ({
          source,
          sourceHandle,
          target,
          kind: data?.kind,
        })),
    ).toEqual([
      {
        source: getStepNodeId("check"),
        sourceHandle: "false",
        target: getStepNodeId("forEach"),
        kind: "inner",
      },
      {
        source: getStepNodeId("check"),
        sourceHandle: "true",
        target: getStepNodeId("forEach"),
        kind: "connection",
      },
    ]);
    /* Yes takes its new name; No, the catch-all, keeps its own. */
    expect(
      graph.nodes.find(({ id }) => id === getStepNodeId("check"))?.data,
    ).toMatchObject({
      paths: [
        { outputName: "true", name: "Over budget", connected: true },
        { outputName: "false", name: "No", connected: true },
      ],
      lineFromStep: false,
    });
  });

  it("marks a line from a step with paths that leaves none of them, so it isn't drawn from a path's port", () => {
    const graph = graphOf([
      actionStep("check", { actionDefinitionId: "if" }),
      actionStep("either", { runAfter: [{ stepId: "check" }] }),
    ]);

    expect(
      graph.nodes.find(({ id }) => id === getStepNodeId("check"))?.data,
    ).toMatchObject({
      paths: [
        { outputName: "true", connected: false },
        { outputName: "false", connected: false },
      ],
      lineFromStep: true,
    });
  });

  it("puts Start a gap to the left of the leftmost step with nothing before it", () => {
    const graph = graphOf([
      actionStep("later", { position: { x: 500, y: 300 } }),
      actionStep("first", { position: { x: 100, y: 80 } }),
      actionStep("after", {
        position: { x: -400, y: 0 },
        runAfter: [{ stepId: "later" }],
      }),
    ]);

    expect(graph.nodes.find(({ id }) => id === startNodeId)?.position).toEqual({
      x: 100 - 200 - 64,
      y: 80,
    });
  });

  it("stacks the triggers left of Start, centred on it and leading into it, fixed in place", () => {
    const triggers: TriggerCard[] = [
      { kind: "manual", line: "On", on: true },
      { kind: "schedule", line: "1 paused", on: false },
    ];
    const graph = graphOf(
      [actionStep("first", { position: { x: 500, y: 100 } })],
      new Map(),
      new Set(),
      triggers,
    );

    /* Start is at (236, 100); a card is 200 by 59, with a gap of 64 across and 16 down between triggers. */
    expect(graph.nodes.slice(0, 2)).toEqual([
      {
        id: getTriggerNodeId("manual"),
        type: "trigger",
        position: { x: 236 - 200 - 64, y: 100 - (59 + 16) / 2 },
        data: triggers[0],
        draggable: false,
        deletable: false,
        connectable: false,
      },
      {
        id: getTriggerNodeId("schedule"),
        type: "trigger",
        position: { x: 236 - 200 - 64, y: 100 + (59 + 16) / 2 },
        data: triggers[1],
        draggable: false,
        deletable: false,
        connectable: false,
      },
    ]);
    expect(
      graph.edges.filter(({ target }) => target === startNodeId),
    ).toMatchObject([
      {
        source: getTriggerNodeId("manual"),
        data: { kind: "trigger", ghost: true },
        deletable: false,
        selectable: false,
      },
      {
        source: getTriggerNodeId("schedule"),
        data: { kind: "trigger", ghost: true },
        deletable: false,
        selectable: false,
      },
    ]);
  });

  it("draws the trigger that started a run with a solid line into Start", () => {
    const graph = graphOf(
      [actionStep("first", { position: { x: 500, y: 100 } })],
      new Map(),
      new Set(),
      [
        {
          kind: "schedule",
          line: "Monthly review",
          on: true,
          run: {
            mark: { state: "done", items: null },
            featured: false,
            live: false,
          },
        },
      ],
    );

    expect(
      graph.edges.find(({ target }) => target === startNodeId)?.data,
    ).toEqual({ kind: "trigger", ghost: false });
  });
});
