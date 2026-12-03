import { describe, expect, it } from "vitest";

import { selectionOfEntityIdProblem } from "./entity-id-selection";

import type { EntityIdKind, EntityIdProblem } from "@hashintel/petrinaut-core";

const problem = (
  entityKind: EntityIdKind,
  componentId: string | null = null,
): EntityIdProblem => ({
  kind: "entityId",
  reason: "duplicate",
  entityKind,
  componentId,
  id: "Queue",
  severity: "error",
  message: "",
});

describe("selectionOfEntityIdProblem", () => {
  it("selects an entity of the open net by its kind and id", () => {
    const kinds = [
      "place",
      "transition",
      "componentInstance",
      "fusion",
      "type",
      "differentialEquation",
      "parameter",
    ] as const;

    expect(
      kinds.map((kind) => selectionOfEntityIdProblem(problem(kind), null)),
    ).toEqual(kinds.map((type) => ({ type, id: "Queue" })));
    expect(
      selectionOfEntityIdProblem(problem("place", "Stage"), "Stage"),
    ).toEqual({ type: "place", id: "Queue" });
  });

  it("selects nothing in a net that is not open", () => {
    expect(
      selectionOfEntityIdProblem(problem("place", "Stage"), null),
    ).toBeNull();
    expect(selectionOfEntityIdProblem(problem("place"), "Stage")).toBeNull();
  });

  it("selects nothing of a kind the selection cannot name", () => {
    const kinds = [
      "component",
      "metric",
      "scenario",
      "typeElement",
      "scenarioParameter",
    ] as const;

    expect(
      kinds.map((kind) => selectionOfEntityIdProblem(problem(kind), null)),
    ).toEqual(kinds.map(() => null));
  });
});
