import { describe, expect, it } from "vitest";

import {
  getDocumentUri,
  getMetricDocumentUri,
  type Diagnostic,
} from "@hashintel/petrinaut-core";

import { groupDiagnosticsByEntity } from "./group-diagnostics";

const diagnostic = (message: string): Diagnostic => ({
  message,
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
        errorCount: 3,
        documents: [
          { uri: lambda, part: "Lambda", diagnostics: lambdaDiagnostics },
          { uri: kernel, part: "Kernel", diagnostics: kernelDiagnostics },
        ],
      },
    ]);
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
