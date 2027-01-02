import { describe, expect, it } from "vitest";

import { revealOfEntityNameProblem } from "./entity-name-reveal";

import type { EntityNameProblem } from "@hashintel/petrinaut-core";

const problem = (
  located: Pick<EntityNameProblem, "entityKind" | "componentId" | "id"> &
    Pick<Partial<EntityNameProblem>, "ownerId">,
): EntityNameProblem => ({
  kind: "entityName",
  reason: "duplicate",
  name: "Queue",
  severity: "error",
  message: "any",
  ...located,
});

describe("revealOfEntityNameProblem", () => {
  it("selects an entity of a net in the net that holds it", () => {
    expect(
      revealOfEntityNameProblem(
        problem({ entityKind: "transition", componentId: "stage", id: "t1" }),
      ),
    ).toEqual({
      componentId: "stage",
      selection: { type: "transition", id: "t1" },
    });
    expect(
      revealOfEntityNameProblem(
        problem({ entityKind: "parameter", componentId: null, id: "p1" }),
      ),
    ).toEqual({
      componentId: null,
      selection: { type: "parameter", id: "p1" },
    });
    expect(
      revealOfEntityNameProblem(
        problem({ entityKind: "visualizer", componentId: "stage", id: "v1" }),
      ),
    ).toEqual({
      componentId: "stage",
      selection: { type: "visualizer", id: "v1" },
    });
  });

  it("shows a token attribute by its token type", () => {
    expect(
      revealOfEntityNameProblem(
        problem({
          entityKind: "typeElement",
          componentId: "stage",
          ownerId: "ticket",
          id: "age",
        }),
      ),
    ).toEqual({
      componentId: "stage",
      selection: { type: "type", id: "ticket" },
    });
  });

  it("opens the net of a component", () => {
    expect(
      revealOfEntityNameProblem(
        problem({ entityKind: "component", componentId: null, id: "stage" }),
      ),
    ).toEqual({ componentId: "stage" });
  });

  it("selects a metric and a constraint of the document", () => {
    for (const entityKind of ["metric", "constraint"] as const) {
      expect(
        revealOfEntityNameProblem(
          problem({ entityKind, componentId: null, id: "any" }),
        ),
      ).toEqual({
        componentId: null,
        selection: { type: entityKind, id: "any" },
      });
    }
  });

  it("leads nowhere from what Simulate mode edits", () => {
    expect(
      revealOfEntityNameProblem(
        problem({ entityKind: "scenario", componentId: null, id: "any" }),
      ),
    ).toBeNull();
    expect(
      revealOfEntityNameProblem(
        problem({
          entityKind: "scenarioParameter",
          componentId: null,
          ownerId: "scenario",
          id: "any",
        }),
      ),
    ).toBeNull();
  });
});
