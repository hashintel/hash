import { describe, expect, it } from "vitest";

import {
  DiagnosticSeverity,
  getDocumentUri,
  getMetricDocumentUri,
  type Diagnostic,
} from "@hashintel/petrinaut-core";

import { groupDiagnosticsByEntity } from "./group-diagnostics";

const diagnostic = (
  message: string,
  severity?: DiagnosticSeverity,
): Diagnostic => ({
  message,
  severity,
  range: {
    start: { line: 0, character: 0 },
    end: { line: 0, character: 1 },
  },
});

const net = {
  transitions: [{ id: "t1", name: "Ship" }],
  differentialEquations: [{ id: "de1", name: "Decay" }],
  places: [{ id: "p1", name: "Depot" }],
};

describe("groupDiagnosticsByEntity", () => {
  it("lists a transition's lambda and kernel under the one transition", () => {
    const lambda = getDocumentUri("transition-lambda", "t1");
    const kernel = getDocumentUri("transition-kernel", "t1");
    const lambdaDiagnostics = [diagnostic("first"), diagnostic("second")];
    const kernelDiagnostics = [diagnostic("third")];

    expect(
      groupDiagnosticsByEntity(
        new Map([
          [lambda, lambdaDiagnostics],
          [kernel, kernelDiagnostics],
        ]),
        net,
      ),
    ).toEqual([
      {
        entityType: "transition",
        entityId: "t1",
        componentId: null,
        label: "Transition: Ship",
        counts: { error: 3, warning: 0, info: 0 },
        documents: [
          { uri: lambda, part: "Lambda", diagnostics: lambdaDiagnostics },
          { uri: kernel, part: "Kernel", diagnostics: kernelDiagnostics },
        ],
      },
    ]);
  });

  it("counts an entity's errors, warnings and notes apart", () => {
    const [group] = groupDiagnosticsByEntity(
      new Map([
        [
          getDocumentUri("transition-lambda", "t1"),
          [diagnostic("never fires", DiagnosticSeverity.Warning)],
        ],
        [
          getDocumentUri("transition-kernel", "t1"),
          [
            diagnostic("no such name", DiagnosticSeverity.Error),
            diagnostic("shared sample", DiagnosticSeverity.Information),
            diagnostic("unused binding", DiagnosticSeverity.Hint),
          ],
        ],
      ]),
      net,
    );

    expect(group?.counts).toEqual({ error: 1, warning: 1, info: 2 });
  });

  it("names what each entity is, and no part where it has one code", () => {
    const groups = groupDiagnosticsByEntity(
      new Map([
        [getDocumentUri("place-visualizer", "p1"), [diagnostic("first")]],
        [
          getDocumentUri("differential-equation", "de1"),
          [diagnostic("second")],
        ],
      ]),
      net,
    );

    expect(
      groups.map((group) => [
        group.entityType,
        group.label,
        group.documents.map((codeDocument) => codeDocument.part),
      ]),
    ).toEqual([
      ["place", "Place: Depot", ["Visualizer"]],
      ["differentialEquation", "Differential Equation: Decay", [null]],
    ]);
  });

  it("lists a metric and a constraint under its name, as the item a click selects", () => {
    const metric = getDocumentUri("metric", "m1");
    const constraint = getDocumentUri("constraint", "c1");
    const groups = groupDiagnosticsByEntity(
      new Map([
        [metric, [diagnostic("first")]],
        [constraint, [diagnostic("second")]],
      ]),
      {
        ...net,
        metrics: [{ id: "m1", name: "Backlog" }],
        constraints: [{ id: "c1", name: "ShortQueue" }],
      },
    );

    expect(
      groups.map((group) => [
        group.entityType,
        group.entityId,
        group.label,
        group.documents.map((codeDocument) => codeDocument.part),
      ]),
    ).toEqual([
      ["metric", "m1", "Metric: Backlog", [null]],
      ["constraint", "c1", "Constraint: ShortQueue", [null]],
    ]);

    // A net with no list of metrics names the metric by its id.
    const [unnamed] = groupDiagnosticsByEntity(
      new Map([[metric, [diagnostic("first")]]]),
      net,
    );
    expect(unnamed?.label).toBe("Metric: m1");
  });

  it("lists a visualizer under its name, with the net that holds it", () => {
    const groups = groupDiagnosticsByEntity(
      new Map([
        [getDocumentUri("net-visualizer", "v1"), [diagnostic("first")]],
        [getDocumentUri("net-visualizer", "v2"), [diagnostic("second")]],
      ]),
      {
        ...net,
        visualizers: [{ id: "v1", name: "Map" }],
        components: [
          { id: "station", visualizers: [{ id: "v2", name: "Bays" }] },
        ],
      },
    );

    expect(
      groups.map(({ entityType, label, componentId }) => [
        entityType,
        label,
        componentId,
      ]),
    ).toEqual([
      ["visualizer", "Visualizer: Map", null],
      ["visualizer", "Visualizer: Bays", "station"],
    ]);
  });

  it("falls back to the id of an entity the net does not hold", () => {
    const [group] = groupDiagnosticsByEntity(
      new Map([[getDocumentUri("transition-kernel", "gone"), []]]),
      net,
    );

    expect(group?.label).toBe("Transition: gone");
  });

  it("leaves out a document that is not the code of an entity", () => {
    expect(
      groupDiagnosticsByEntity(
        new Map([[getMetricDocumentUri("session"), [diagnostic("first")]]]),
        net,
      ),
    ).toEqual([]);
  });
});
