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

describe("groupDiagnosticsByEntity", () => {
  it("lists a transition's lambda and kernel under the one transition", () => {
    const lambda = getDocumentUri("transition-lambda", "Ship");
    const kernel = getDocumentUri("transition-kernel", "Ship");
    const lambdaDiagnostics = [diagnostic("first"), diagnostic("second")];
    const kernelDiagnostics = [diagnostic("third")];

    expect(
      groupDiagnosticsByEntity(
        new Map([
          [lambda, lambdaDiagnostics],
          [kernel, kernelDiagnostics],
        ]),
      ),
    ).toEqual([
      {
        entityType: "transition",
        entityId: "Ship",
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
          getDocumentUri("transition-lambda", "Ship"),
          [diagnostic("never fires", DiagnosticSeverity.Warning)],
        ],
        [
          getDocumentUri("transition-kernel", "Ship"),
          [
            diagnostic("no such name", DiagnosticSeverity.Error),
            diagnostic("shared sample", DiagnosticSeverity.Information),
            diagnostic("unused binding", DiagnosticSeverity.Hint),
          ],
        ],
      ]),
    );

    expect(group?.counts).toEqual({ error: 1, warning: 1, info: 2 });
  });

  it("names what each entity is, and no part where it has one code", () => {
    const groups = groupDiagnosticsByEntity(
      new Map([
        [getDocumentUri("place-visualizer", "Depot"), [diagnostic("first")]],
        [
          getDocumentUri("differential-equation", "Decay"),
          [diagnostic("second")],
        ],
      ]),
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

  it("leaves out a document that is not the code of an entity", () => {
    expect(
      groupDiagnosticsByEntity(
        new Map([[getMetricDocumentUri("session"), [diagnostic("first")]]]),
      ),
    ).toEqual([]);
  });
});
