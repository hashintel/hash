import { describe, expect, test } from "vitest";

import {
  parseSDCPNFile,
  type EntityIdMigration,
} from "@hashintel/petrinaut-core";

import {
  adjustedIdsMessage,
  pastedIdsMessage,
  unrewrittenCodeMessage,
} from "./id-change-messages";

describe("pastedIdsMessage", () => {
  test("says nothing where every pasted entity kept its id", () => {
    expect(pastedIdsMessage([])).toBeNull();
  });

  test("names the id one entity came with and the id it took", () => {
    expect(
      pastedIdsMessage([{ type: "place", from: "Queue", to: "Queue2" }]),
    ).toBe("Pasted `Queue` as `Queue2`");
    // An id put in the form of its kind reads the same way.
    expect(
      pastedIdsMessage([{ type: "place", from: "place__old", to: "PlaceOld" }]),
    ).toBe("Pasted `place__old` as `PlaceOld`");
  });

  test("counts several numbered ids and names up to three", () => {
    expect(
      pastedIdsMessage([
        { type: "place", from: "Queue", to: "Queue2" },
        { type: "transition", from: "Arrival", to: "Arrival2" },
        { type: "parameter", from: "rate", to: "rate_2" },
      ]),
    ).toBe("3 pasted IDs were numbered: `Queue2`, `Arrival2`, `rate_2`");
  });

  test("counts the ids beyond the third", () => {
    expect(
      pastedIdsMessage([
        { type: "place", from: "Queue", to: "Queue2" },
        { type: "transition", from: "Arrival", to: "Arrival2" },
        { type: "parameter", from: "rate", to: "rate_2" },
        { type: "type", from: "Token", to: "Token2" },
        { type: "differentialEquation", from: "Decay", to: "Decay3" },
      ]),
    ).toBe(
      "5 pasted IDs were numbered: `Queue2`, `Arrival2`, `rate_2` and 2 more",
    );
  });

  test("does not call an id numbered that was only put in the form of its kind", () => {
    expect(
      pastedIdsMessage([
        { type: "place", from: "Queue", to: "Queue2" },
        { type: "place", from: "place__old", to: "PlaceOld" },
      ]),
    ).toBe("2 pasted IDs were changed: `Queue2`, `PlaceOld`");
  });
});

/** What reading a file saved before ids were readable reports of its ids. */
const migrationOf = (file: object): EntityIdMigration | null => {
  const result = parseSDCPNFile({ version: 1, title: "Older", ...file });
  if (!result.ok) {
    throw new Error(result.error);
  }
  return result.idMigration;
};

/** A transition of an older file whose lambda is a string that never ends. */
const unreadable = (id: string, name: string) => ({
  id,
  name,
  inputArcs: [{ placeId: "p1" }],
  outputArcs: [],
  lambdaCode: 'return input["Raw material',
});

describe("adjustedIdsMessage", () => {
  test("says nothing for a file that needed no migration", () => {
    expect(migrationOf({ places: [{ id: "Queue" }], transitions: [] })).toBe(
      null,
    );
    expect(adjustedIdsMessage(null)).toBeNull();
  });

  test("says nothing where every name became the id as written", () => {
    const migration = migrationOf({
      places: [{ id: "p1", name: "Queue" }],
      transitions: [],
    });

    expect(migration).not.toBeNull();
    expect(adjustedIdsMessage(migration)).toBeNull();
  });

  test("counts one name that was changed to fit", () => {
    expect(
      adjustedIdsMessage(
        migrationOf({
          places: [{ id: "p1", name: "Raw material" }],
          transitions: [],
        }),
      ),
    ).toBe(
      "IDs were made from the names in this file. 1 was changed to fit: put in the right case, shortened or numbered.",
    );
  });

  test("counts several", () => {
    expect(
      adjustedIdsMessage(
        migrationOf({
          places: [
            { id: "p1", name: "Queue" },
            // Numbered: the first place took the name.
            { id: "p2", name: "Queue" },
            { id: "p3", name: "Raw material" },
          ],
          transitions: [],
        }),
      ),
    ).toBe(
      "IDs were made from the names in this file. 2 were changed to fit: put in the right case, shortened or numbered.",
    );
  });
});

describe("unrewrittenCodeMessage", () => {
  test("says nothing where all code was rewritten, or none had to be", () => {
    expect(unrewrittenCodeMessage(null)).toBeNull();
    expect(
      unrewrittenCodeMessage(
        migrationOf({
          places: [{ id: "p1", name: "Raw material" }],
          transitions: [
            {
              id: "t1",
              name: "Consume",
              inputArcs: [{ placeId: "p1" }],
              outputArcs: [],
              lambdaCode: 'return input["Raw material"].length > 0;',
            },
          ],
        }),
      ),
    ).toBeNull();
  });

  test("names the entity of one piece of code, which Diagnostics lists", () => {
    expect(
      unrewrittenCodeMessage(
        migrationOf({
          places: [{ id: "p1", name: "Raw material" }],
          transitions: [unreadable("t1", "Consume")],
        }),
      ),
    ).toBe(
      "1 piece of code still reads a former name and was left as written, in `Consume`. The Diagnostics tab lists the errors.",
    );
  });

  test("counts the pieces and names each entity once", () => {
    expect(
      unrewrittenCodeMessage(
        migrationOf({
          places: [{ id: "p1", name: "Raw material" }],
          transitions: [
            {
              ...unreadable("t1", "Consume"),
              transitionKernelCode: 'return { "Raw material',
            },
            unreadable("t2", "Discard"),
          ],
        }),
      ),
    ).toBe(
      "3 pieces of code still read a former name and were left as written, in `Consume`, `Discard`. The Diagnostics tab lists the errors.",
    );
  });

  test("counts the entities beyond the third", () => {
    expect(
      unrewrittenCodeMessage(
        migrationOf({
          places: [{ id: "p1", name: "Raw material" }],
          transitions: [
            unreadable("t1", "Consume"),
            unreadable("t2", "Discard"),
            unreadable("t3", "Inspect"),
            unreadable("t4", "Return"),
            unreadable("t5", "Store"),
          ],
        }),
      ),
    ).toBe(
      "5 pieces of code still read a former name and were left as written, in `Consume`, `Discard`, `Inspect` and 2 more. The Diagnostics tab lists the errors.",
    );
  });

  test("points to Diagnostics for the code of a differential equation", () => {
    expect(
      unrewrittenCodeMessage(
        migrationOf({
          places: [],
          transitions: [],
          types: [
            {
              id: "type-1",
              name: "Patient",
              elements: [{ elementId: "e1", name: "painLevel", type: "real" }],
            },
          ],
          differentialEquations: [
            {
              id: "d1",
              name: "Pain relief",
              colorId: "type-1",
              code: 'return { painLevel: -1 }; "never ends',
            },
          ],
        }),
      ),
    ).toBe(
      "1 piece of code still reads a former name and was left as written, in `PainRelief`. The Diagnostics tab lists the errors.",
    );
  });

  test("does not point to Diagnostics for a metric, whose code the tab does not check", () => {
    expect(
      unrewrittenCodeMessage(
        migrationOf({
          places: [{ id: "p1", name: "Raw material" }],
          transitions: [unreadable("t1", "Consume")],
          metrics: [
            {
              id: "m1",
              name: "Stock",
              code: 'return state.places["Raw material',
            },
          ],
        }),
      ),
    ).toBe(
      "2 pieces of code still read a former name and were left as written, in `Consume`, `stock`.",
    );
  });
});
