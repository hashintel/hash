import { describe, expect, it } from "vitest";

import {
  ENTITY_ID_MAX_LENGTH,
  entityIdCases,
  entityIdKinds,
  formatEntityId,
  isEntityId,
  newEntityId,
  uniqueEntityId,
  validateEntityId,
} from "./entity-id";

/** Why `id` cannot be the id of an entity of `kind`, or null where it can. */
const errorOf = (
  kind: Parameters<typeof validateEntityId>[0],
  id: string,
): string | null => {
  const result = validateEntityId(kind, id);
  return result.valid ? null : result.error;
};

describe("validateEntityId", () => {
  it.each(["Queue", "Stage1", "SIRModel", "A", "X2Y"])(
    "takes %s as the id of a place",
    (id) => {
      expect(validateEntityId("place", id)).toEqual({ valid: true, id });
    },
  );

  it.each(["queue", "Serve_Customer", "1Stage", "Serve Customer", "Queue-2"])(
    "refuses %s as the id of a place",
    (id) => {
      expect(errorOf("place", id)).toContain("PascalCase");
    },
  );

  it.each(["arrival_rate", "dt", "param1", "max_retries_2"])(
    "takes %s as the id of a parameter",
    (id) => {
      expect(isEntityId("parameter", id)).toBe(true);
    },
  );

  it.each(["ArrivalRate", "arrival__rate", "_private", "1param", "rate_"])(
    "refuses %s as the id of a parameter",
    (id) => {
      expect(errorOf("parameter", id)).toContain("snake_case");
    },
  );

  it("refuses an empty id and one that is too long", () => {
    expect(validateEntityId("metric", "")).toEqual({
      valid: false,
      error: "The ID of a metric cannot be empty.",
    });
    const long = "A".repeat(ENTITY_ID_MAX_LENGTH + 1);
    expect(isEntityId("metric", long.slice(1))).toBe(true);
    expect(validateEntityId("metric", long)).toEqual({
      valid: false,
      error:
        "The ID of a metric is 32 characters at most, and this one has 33.",
    });
  });

  it("refuses a word code reads as something else, and takes the name of a function", () => {
    for (const word of ["and", "not", "in", "true", "acc", "constructor"]) {
      expect(errorOf("parameter", word)).toContain("reads as something else");
    }
    for (const word of ["max", "count", "ratio", "sum"]) {
      expect(isEntityId("parameter", word)).toBe(true);
    }
  });

  it("gives every kind a case", () => {
    expect(Object.keys(entityIdCases).toSorted()).toEqual(
      [...entityIdKinds].toSorted(),
    );
    // What code reads as `input.<id>` is PascalCase.
    expect(entityIdCases.place).toBe("pascal");
    expect(entityIdCases.componentInstance).toBe("pascal");
    expect(entityIdCases.typeElement).toBe("snake");
    expect(entityIdCases.metric).toBe("pascal");
    expect(entityIdCases.scenario).toBe("pascal");
    expect(entityIdCases.scenarioParameter).toBe("snake");
  });
});

describe("formatEntityId", () => {
  it("leaves an id that is already one as it is", () => {
    expect(formatEntityId("place", "HTTPServer")).toBe("HTTPServer");
    expect(formatEntityId("parameter", "param1")).toBe("param1");
    expect(formatEntityId("transition", "  Serve  ")).toBe("Serve");
  });

  it.each([
    ["Start Production", "StartProduction"],
    ["customer demand arrives", "CustomerDemandArrives"],
    ["SIR model", "SIRModel"],
    ["serve_customer", "ServeCustomer"],
    ["queue", "Queue"],
    ["Café №2 (main)", "CafeNo2Main"],
    ["1st stage", "Transition1stStage"],
    ["%%%", "Transition"],
  ])("writes %s as the transition %s", (text, id) => {
    expect(formatEntityId("transition", text)).toBe(id);
    expect(isEntityId("transition", id)).toBe(true);
  });

  it.each([
    ["Infected Fraction", "infected_fraction"],
    ["machineDamageRatio", "machine_damage_ratio"],
    ["HTTPServer errors", "http_server_errors"],
    ["Average  wait (s)", "average_wait_s"],
    ["rate2", "rate2"],
    ["2nd wave", "parameter_2nd_wave"],
    ["", "parameter"],
  ])("writes %s as the parameter %s", (text, id) => {
    expect(formatEntityId("parameter", text)).toBe(id);
    expect(isEntityId("parameter", id)).toBe(true);
  });

  it.each([
    ["Infected Fraction", "InfectedFraction"],
    ["infected_fraction", "InfectedFraction"],
    ["2nd wave", "Metric2ndWave"],
    ["", "Metric"],
  ])("writes %s as the metric %s", (text, id) => {
    expect(formatEntityId("metric", text)).toBe(id);
    expect(isEntityId("metric", id)).toBe(true);
  });

  it("writes a scenario in PascalCase too", () => {
    expect(formatEntityId("scenario", "Busy day")).toBe("BusyDay");
    expect(formatEntityId("scenario", "seasonal_flu")).toBe("SeasonalFlu");
  });

  it("cuts a long text to the longest an id can be, without a loose underscore", () => {
    const id = formatEntityId(
      "parameter",
      "share of the population that is currently infected",
    );
    expect(id).toBe("share_of_the_population_that_is");
    expect(id.length).toBeLessThanOrEqual(ENTITY_ID_MAX_LENGTH);
    expect(
      formatEntityId("place", "Customers waiting at the front counter today"),
    ).toBe("CustomersWaitingAtTheFrontCounte");
  });
});

describe("uniqueEntityId", () => {
  it("keeps an id nobody has", () => {
    expect(uniqueEntityId("place", "Queue", new Set(["Served"]))).toBe("Queue");
  });

  it("numbers an id that is taken, counting on from the number it has", () => {
    expect(uniqueEntityId("place", "Queue", new Set(["Queue"]))).toBe("Queue2");
    expect(uniqueEntityId("metric", "Queue", new Set(["Queue"]))).toBe(
      "Queue2",
    );
    expect(
      uniqueEntityId("place", "Queue2", new Set(["Queue", "Queue2", "Queue3"])),
    ).toBe("Queue4");
    expect(uniqueEntityId("parameter", "rate", new Set(["rate"]))).toBe(
      "rate_2",
    );
    expect(
      uniqueEntityId("parameter", "rate_2", new Set(["rate", "rate_2"])),
    ).toBe("rate_3");
    expect(uniqueEntityId("parameter", "param1", new Set(["param1"]))).toBe(
      "param2",
    );
  });

  it("does not let a place and a parameter collide by their letters alone", () => {
    expect(uniqueEntityId("parameter", "queue", new Set(["Queue"]))).toBe(
      "queue",
    );
  });

  it("formats what it is given, and steps over a reserved word", () => {
    expect(uniqueEntityId("transition", "start production", new Set())).toBe(
      "StartProduction",
    );
    expect(uniqueEntityId("parameter", "in", new Set())).toBe("in_2");
    expect(uniqueEntityId("parameter", "not", new Set(["not_2"]))).toBe(
      "not_3",
    );
  });

  it("cuts the words, not the number, where the whole would be too long", () => {
    const long = "A".repeat(ENTITY_ID_MAX_LENGTH);
    const id = uniqueEntityId("place", long, new Set([long]));
    expect(id).toBe(`${"A".repeat(ENTITY_ID_MAX_LENGTH - 1)}2`);
    expect(isEntityId("place", id)).toBe(true);
  });
});

describe("newEntityId", () => {
  it("starts each kind from its own word", () => {
    expect(newEntityId("place", new Set())).toBe("Place1");
    expect(newEntityId("place", new Set(["Place1", "Place2"]))).toBe("Place3");
    expect(newEntityId("parameter", new Set())).toBe("parameter_1");
    expect(newEntityId("parameter", new Set(["parameter_1"]))).toBe(
      "parameter_2",
    );
    expect(newEntityId("metric", new Set())).toBe("Metric1");
    expect(newEntityId("metric", new Set(["Metric1"]))).toBe("Metric2");
    expect(newEntityId("scenario", new Set())).toBe("Scenario1");
    expect(newEntityId("typeElement", new Set())).toBe("dimension_1");
  });
});
