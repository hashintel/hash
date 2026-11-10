import { describe, expect, test } from "vitest";

import { explainUnreadable } from "./unreadable-document-page";

describe("explainUnreadable", () => {
  test("names each key the build does not read once, without list positions", () => {
    const { body, detail } = explainUnreadable({
      kind: "unknown-keys",
      keys: [
        ["places", 0, "dynamics"],
        ["places", 1, "dynamics"],
        ["differentialEquations", 0, "arity"],
        ["subnets", 0, "places", 2, "dynamics"],
      ],
    });

    expect(detail).toBe(
      "Fields not read: places.dynamics, differentialEquations.arity, subnets.places.dynamics",
    );
    expect(body).toContain("opening it here would lose them");
  });

  test("passes on what stopped a failed read", () => {
    const { body, detail } = explainUnreadable({
      kind: "failed",
      message: "Cannot read properties of undefined (reading 'length')",
    });

    expect(detail).toBe(
      "Technical detail: Cannot read properties of undefined (reading 'length')",
    );
    expect(body).toContain("cannot read this document");
  });
});
