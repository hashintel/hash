import { describe, expect, it } from "vitest";

import {
  ENTITY_NAME_MAX_LENGTH,
  entityNameCases,
  entityNameKinds,
  formatEntityName,
  isEntityName,
  newEntityName,
  settleEntityNames,
  uniqueEntityName,
  validateEntityName,
} from "./entity-name";

/** Why `name` cannot be the name of an entity of `kind`, or null where it can. */
const errorOf = (
  kind: Parameters<typeof validateEntityName>[0],
  name: string,
): string | null => {
  const result = validateEntityName(kind, name);
  return result.valid ? null : result.error;
};

describe("validateEntityName", () => {
  it.each(["Queue", "Stage1", "SIRModel", "A", "X2Y"])(
    "takes %s as the name of a place",
    (name) => {
      expect(validateEntityName("place", name)).toEqual({ valid: true, name });
    },
  );

  it.each(["queue", "Serve_Customer", "1Stage", "Serve Customer", "Queue-2"])(
    "refuses %s as the name of a place",
    (name) => {
      expect(errorOf("place", name)).toContain("PascalCase");
    },
  );

  it.each(["arrival_rate", "dt", "param1", "max_retries_2"])(
    "takes %s as the name of a parameter",
    (name) => {
      expect(isEntityName("parameter", name)).toBe(true);
    },
  );

  it.each(["ArrivalRate", "arrival__rate", "_private", "1param", "rate_"])(
    "refuses %s as the name of a parameter",
    (name) => {
      expect(errorOf("parameter", name)).toContain("snake_case");
    },
  );

  it("refuses an empty name and one that is too long", () => {
    expect(validateEntityName("metric", "")).toEqual({
      valid: false,
      error: "The name of a metric cannot be empty.",
    });
    const long = "A".repeat(ENTITY_NAME_MAX_LENGTH + 1);
    expect(isEntityName("metric", long.slice(1))).toBe(true);
    expect(validateEntityName("metric", long)).toEqual({
      valid: false,
      error:
        "The name of a metric is 32 characters at most, and this one has 33.",
    });
  });

  it("refuses a word code reads as something else, and takes the name of a function", () => {
    for (const word of ["and", "not", "in", "true", "acc", "constructor"]) {
      expect(errorOf("parameter", word)).toContain("reads as something else");
    }
    for (const word of ["max", "count", "ratio", "sum"]) {
      expect(isEntityName("parameter", word)).toBe(true);
    }
  });

  it("gives every kind a case", () => {
    expect(Object.keys(entityNameCases).toSorted()).toEqual(
      [...entityNameKinds].toSorted(),
    );
    // What code reads as `input.<name>` is PascalCase.
    expect(entityNameCases.place).toBe("pascal");
    expect(entityNameCases.componentInstance).toBe("pascal");
    expect(entityNameCases.typeElement).toBe("snake");
    expect(entityNameCases.metric).toBe("pascal");
    expect(entityNameCases.scenario).toBe("pascal");
    expect(entityNameCases.scenarioParameter).toBe("snake");
  });
});

describe("formatEntityName", () => {
  it("leaves a name that is already one as it is", () => {
    expect(formatEntityName("place", "HTTPServer")).toBe("HTTPServer");
    expect(formatEntityName("parameter", "param1")).toBe("param1");
    expect(formatEntityName("transition", "  Serve  ")).toBe("Serve");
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
  ])("writes %s as the transition %s", (text, name) => {
    expect(formatEntityName("transition", text)).toBe(name);
    expect(isEntityName("transition", name)).toBe(true);
  });

  it.each([
    ["Infected Fraction", "infected_fraction"],
    ["machineDamageRatio", "machine_damage_ratio"],
    ["HTTPServer errors", "http_server_errors"],
    ["Average  wait (s)", "average_wait_s"],
    ["rate2", "rate2"],
    ["2nd wave", "parameter_2nd_wave"],
    ["", "parameter"],
  ])("writes %s as the parameter %s", (text, name) => {
    expect(formatEntityName("parameter", text)).toBe(name);
    expect(isEntityName("parameter", name)).toBe(true);
  });

  it.each([
    ["Infected Fraction", "InfectedFraction"],
    ["infected_fraction", "InfectedFraction"],
    ["2nd wave", "Metric2ndWave"],
    ["", "Metric"],
  ])("writes %s as the metric %s", (text, name) => {
    expect(formatEntityName("metric", text)).toBe(name);
    expect(isEntityName("metric", name)).toBe(true);
  });

  it("writes a scenario in PascalCase too", () => {
    expect(formatEntityName("scenario", "Busy day")).toBe("BusyDay");
    expect(formatEntityName("scenario", "seasonal_flu")).toBe("SeasonalFlu");
  });

  it("cuts a long text to the longest a name can be, without a loose underscore", () => {
    const name = formatEntityName(
      "parameter",
      "share of the population that is currently infected",
    );
    expect(name).toBe("share_of_the_population_that_is");
    expect(name.length).toBeLessThanOrEqual(ENTITY_NAME_MAX_LENGTH);
    expect(
      formatEntityName("place", "Customers waiting at the front counter today"),
    ).toBe("CustomersWaitingAtTheFrontCounte");
  });
});

describe("formatEntityName on a long text", () => {
  it("splits a run of capitals before the word that follows it", () => {
    expect(formatEntityName("parameter", "HTTPServerRate")).toBe(
      "http_server_rate",
    );
    expect(formatEntityName("place", "an HTTPServer")).toBe("AnHTTPServer");
  });

  it("reads a run of capitals of any length in one pass", () => {
    // A pass that starts over at every capital takes minutes on this text.
    const text = `${"A".repeat(400_000)}b`;

    expect(formatEntityName("place", text)).toBe(
      "A".repeat(ENTITY_NAME_MAX_LENGTH),
    );
  });
});

describe("uniqueEntityName", () => {
  it("keeps a name nobody has", () => {
    expect(uniqueEntityName("place", "Queue", new Set(["Served"]))).toBe(
      "Queue",
    );
  });

  it("numbers a name that is taken, counting on from the number it has", () => {
    expect(uniqueEntityName("place", "Queue", new Set(["Queue"]))).toBe(
      "Queue2",
    );
    expect(uniqueEntityName("metric", "Queue", new Set(["Queue"]))).toBe(
      "Queue2",
    );
    expect(
      uniqueEntityName(
        "place",
        "Queue2",
        new Set(["Queue", "Queue2", "Queue3"]),
      ),
    ).toBe("Queue4");
    expect(uniqueEntityName("parameter", "rate", new Set(["rate"]))).toBe(
      "rate_2",
    );
    expect(
      uniqueEntityName("parameter", "rate_2", new Set(["rate", "rate_2"])),
    ).toBe("rate_3");
    expect(uniqueEntityName("parameter", "param1", new Set(["param1"]))).toBe(
      "param2",
    );
  });

  it("does not let a place and a parameter collide by their letters alone", () => {
    expect(uniqueEntityName("parameter", "queue", new Set(["Queue"]))).toBe(
      "queue",
    );
  });

  it("formats what it is given, and steps over a reserved word", () => {
    expect(uniqueEntityName("transition", "start production", new Set())).toBe(
      "StartProduction",
    );
    expect(uniqueEntityName("parameter", "in", new Set())).toBe("in_2");
    expect(uniqueEntityName("parameter", "not", new Set(["not_2"]))).toBe(
      "not_3",
    );
  });

  it("takes a number too large to count on from as part of the words", () => {
    // 2^53: adding one gives the same number back.
    const name = "Queue9007199254740992";

    expect(uniqueEntityName("place", name, new Set([name]))).toBe(`${name}2`);
    expect(
      settleEntityNames([
        { kind: "place", name },
        { kind: "place", name },
      ]),
    ).toEqual([name, `${name}2`]);
  });

  it("cuts the words, not the number, where the whole would be too long", () => {
    const long = "A".repeat(ENTITY_NAME_MAX_LENGTH);
    const name = uniqueEntityName("place", long, new Set([long]));
    expect(name).toBe(`${"A".repeat(ENTITY_NAME_MAX_LENGTH - 1)}2`);
    expect(isEntityName("place", name)).toBe(true);
  });
});

describe("settleEntityNames", () => {
  it("keeps the names that follow the rule and brings the others to it", () => {
    expect(
      settleEntityNames([
        { kind: "place", name: "Queue" },
        { kind: "transition", name: "serve customer" },
        { kind: "parameter", name: "arrivalRate" },
      ]),
    ).toEqual(["Queue", "ServeCustomer", "arrival_rate"]);
  });

  it("numbers the later of two entities with one name", () => {
    expect(
      settleEntityNames([
        { kind: "place", name: "Queue" },
        { kind: "transition", name: "Queue" },
        { kind: "place", name: "Queue" },
      ]),
    ).toEqual(["Queue", "Queue2", "Queue3"]);
  });

  it("settles the names that stand before it numbers one", () => {
    // `Queue2` is the name of the third entity, so the second cannot take it.
    expect(
      settleEntityNames([
        { kind: "place", name: "Queue" },
        { kind: "place", name: "Queue" },
        { kind: "place", name: "Queue2" },
      ]),
    ).toEqual(["Queue", "Queue3", "Queue2"]);
  });

  it("counts the names the namespace already has, and adds the ones it gives", () => {
    const taken = new Set(["Queue"]);

    expect(
      settleEntityNames(
        [
          { kind: "place", name: "Queue" },
          { kind: "place", name: "Served" },
        ],
        taken,
      ),
    ).toEqual(["Queue2", "Served"]);
    expect([...taken]).toEqual(["Queue", "Served", "Queue2"]);
  });

  it("gives a reserved word a number", () => {
    expect(settleEntityNames([{ kind: "parameter", name: "not" }])).toEqual([
      "not_2",
    ]);
  });

  it("numbers each of many entities with one name from where the last stopped", () => {
    const names = settleEntityNames(
      Array.from({ length: 2000 }, () => ({
        kind: "place" as const,
        name: "Queue",
      })),
    );

    expect(names).toEqual([
      "Queue",
      ...Array.from({ length: 1999 }, (_, index) => `Queue${index + 2}`),
    ]);
  });

  it("gives each entity the name a count from its own start gives it", () => {
    const longest = "A".repeat(ENTITY_NAME_MAX_LENGTH);
    const texts = [
      "Queue",
      "Queue2",
      "Queue99",
      "queue",
      "rate",
      "rate_2",
      "param1",
      "in",
      "waiting line",
      longest,
      `${longest.slice(1)}9`,
    ];
    const kinds = ["place", "parameter", "transition"] as const;
    const entities = Array.from({ length: 600 }, (_, index) => ({
      kind: kinds[index % kinds.length]!,
      name: texts[(index * 7) % texts.length]!,
    }));

    // The names that stand, then a count of its own for each of the others.
    const taken = new Set<string>();
    const standing = entities.map(({ kind, name }) => {
      if (!isEntityName(kind, name) || taken.has(name)) {
        return undefined;
      }
      taken.add(name);
      return name;
    });
    const counted = standing.map((name, index) => {
      if (name !== undefined) {
        return name;
      }
      const { kind, name: desired } = entities[index]!;
      const unique = uniqueEntityName(kind, desired, taken);
      taken.add(unique);
      return unique;
    });

    const settled = settleEntityNames(entities);

    expect(settled).toEqual(counted);
    expect(new Set(settled).size).toBe(entities.length);
  });

  it("starts the count again where adding one to the number changes nothing", () => {
    // Two below 2^53: the count reaches 2^53, and adding one gives it back.
    const name = "Queue9007199254740990";

    expect(
      settleEntityNames(
        Array.from({ length: 5 }, () => ({ kind: "place" as const, name })),
      ),
    ).toEqual([
      "Queue9007199254740990",
      "Queue9007199254740991",
      "Queue9007199254740992",
      "Queue90071992547409902",
      "Queue90071992547409903",
    ]);
  });
});

describe("newEntityName", () => {
  it("starts each kind from its own word", () => {
    expect(newEntityName("place", new Set())).toBe("Place1");
    expect(newEntityName("place", new Set(["Place1", "Place2"]))).toBe(
      "Place3",
    );
    expect(newEntityName("parameter", new Set())).toBe("parameter_1");
    expect(newEntityName("parameter", new Set(["parameter_1"]))).toBe(
      "parameter_2",
    );
    expect(newEntityName("metric", new Set())).toBe("Metric1");
    expect(newEntityName("metric", new Set(["Metric1"]))).toBe("Metric2");
    expect(newEntityName("scenario", new Set())).toBe("Scenario1");
    expect(newEntityName("typeElement", new Set())).toBe("dimension_1");
  });
});
