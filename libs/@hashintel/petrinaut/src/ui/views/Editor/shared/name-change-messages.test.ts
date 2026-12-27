import { describe, expect, test } from "vitest";

import { parseSDCPNFile } from "@hashintel/petrinaut-core";

import {
  changedNamesMessage,
  pastedNamesMessage,
  unrewrittenCodeMessage,
} from "./name-change-messages";

describe("pastedNamesMessage", () => {
  test("says nothing where every pasted item kept its name", () => {
    expect(pastedNamesMessage([])).toBeNull();
  });

  test("names the name one item came with and the name it took", () => {
    expect(
      pastedNamesMessage([
        { type: "place", id: "p-1", from: "Queue", to: "Queue2" },
      ]),
    ).toBe("Pasted `Queue` as `Queue2`");
    // A name put in the form of its kind reads the same way.
    expect(
      pastedNamesMessage([
        { type: "place", id: "p-1", from: "waiting room", to: "WaitingRoom" },
      ]),
    ).toBe("Pasted `waiting room` as `WaitingRoom`");
  });

  test("counts several numbered names and lists up to three", () => {
    expect(
      pastedNamesMessage([
        { type: "place", id: "p-1", from: "Queue", to: "Queue2" },
        { type: "transition", id: "t-1", from: "Arrival", to: "Arrival2" },
        { type: "parameter", id: "r-1", from: "rate", to: "rate_2" },
      ]),
    ).toBe("3 pasted names were numbered: `Queue2`, `Arrival2`, `rate_2`");
  });

  test("counts the names beyond the third", () => {
    expect(
      pastedNamesMessage([
        { type: "place", id: "p-1", from: "Queue", to: "Queue2" },
        { type: "transition", id: "t-1", from: "Arrival", to: "Arrival2" },
        { type: "parameter", id: "r-1", from: "rate", to: "rate_2" },
        { type: "type", id: "c-1", from: "Token", to: "Token2" },
        {
          type: "differentialEquation",
          id: "d-1",
          from: "Decay",
          to: "Decay3",
        },
      ]),
    ).toBe(
      "5 pasted names were numbered: `Queue2`, `Arrival2`, `rate_2` and 2 more",
    );
  });

  test("does not call a name numbered that was put in the form of its kind", () => {
    expect(
      pastedNamesMessage([
        { type: "place", id: "p-1", from: "Queue", to: "Queue2" },
        { type: "place", id: "p-2", from: "waiting room", to: "WaitingRoom" },
      ]),
    ).toBe("2 pasted names were changed: `Queue2`, `WaitingRoom`");
  });
});

/** What reading a file reports of its names, with the net it gives. */
const read = (file: object) => {
  const result = parseSDCPNFile({ version: 1, title: "Older", ...file });
  if (!result.ok) {
    throw new Error(result.error);
  }
  return result;
};

/** A transition of an older file whose lambda is a string that never ends. */
const unreadable = (id: string, name: string) => ({
  id,
  name,
  inputArcs: [{ placeId: "p1" }],
  outputArcs: [],
  lambdaCode: 'return input["Raw material',
});

describe("changedNamesMessage", () => {
  test("says nothing for a file whose names all stand", () => {
    const { nameChanges } = read({
      places: [{ id: "p1", name: "Queue" }],
      transitions: [],
    });

    expect(nameChanges).toBeNull();
    expect(changedNamesMessage(nameChanges)).toBeNull();
  });

  test("counts one name that was changed to fit", () => {
    expect(
      changedNamesMessage(
        read({
          places: [{ id: "p1", name: "Raw material" }],
          transitions: [],
        }).nameChanges,
      ),
    ).toBe(
      "1 name in this file was changed to fit: put in the right case, shortened or numbered.",
    );
  });

  test("counts several", () => {
    expect(
      changedNamesMessage(
        read({
          places: [
            { id: "p1", name: "Queue" },
            // Numbered: the first place took the name.
            { id: "p2", name: "Queue" },
            { id: "p3", name: "Raw material" },
          ],
          transitions: [],
        }).nameChanges,
      ),
    ).toBe(
      "2 names in this file were changed to fit: put in the right case, shortened or numbered.",
    );
  });
});

describe("unrewrittenCodeMessage", () => {
  const message = (file: object) => {
    const { nameChanges, sdcpn } = read(file);
    return unrewrittenCodeMessage(nameChanges, sdcpn);
  };

  test("says nothing where all code was rewritten, or none had to be", () => {
    expect(
      message({ places: [{ id: "p1", name: "Queue" }], transitions: [] }),
    ).toBeNull();
    expect(
      message({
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
    ).toBeNull();
  });

  test("names the entity of one piece of code, which Diagnostics lists", () => {
    expect(
      message({
        places: [{ id: "p1", name: "Raw material" }],
        transitions: [unreadable("t1", "Consume")],
      }),
    ).toBe(
      "1 piece of code still reads a former name and was left as written, in `Consume`. The Diagnostics tab lists the errors.",
    );
  });

  test("counts the pieces and names each entity once", () => {
    expect(
      message({
        places: [{ id: "p1", name: "Raw material" }],
        transitions: [
          {
            ...unreadable("t1", "Consume"),
            transitionKernelCode: 'return { "Raw material',
          },
          unreadable("t2", "Discard"),
        ],
      }),
    ).toBe(
      "3 pieces of code still read a former name and were left as written, in `Consume`, `Discard`. The Diagnostics tab lists the errors.",
    );
  });

  test("counts the entities beyond the third", () => {
    expect(
      message({
        places: [{ id: "p1", name: "Raw material" }],
        transitions: [
          unreadable("t1", "Consume"),
          unreadable("t2", "Discard"),
          unreadable("t3", "Inspect"),
          unreadable("t4", "Return"),
          unreadable("t5", "Store"),
        ],
      }),
    ).toBe(
      "5 pieces of code still read a former name and were left as written, in `Consume`, `Discard`, `Inspect` and 2 more. The Diagnostics tab lists the errors.",
    );
  });

  test("points to Diagnostics for a metric, whose code the tab checks with the net", () => {
    expect(
      message({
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
    ).toBe(
      "2 pieces of code still read a former name and were left as written, in `Consume`, `Stock`. The Diagnostics tab lists the errors.",
    );
  });

  test("names the constraint whose text reads a name two places shared", () => {
    expect(
      message({
        places: [
          { id: "p1", name: "Queue" },
          { id: "p2", name: "Queue" },
        ],
        transitions: [],
        constraints: [
          { id: "c1", name: "ShortLine", expression: "Queue <= 10" },
        ],
      }),
    ).toBe(
      "1 piece of code still reads a former name and was left as written, in `ShortLine`. Where two objects shared a name, check which of them the code means.",
    );
  });

  test("names the component of code inside one, which Diagnostics does not check", () => {
    expect(
      message({
        places: [],
        transitions: [],
        components: [
          {
            id: "c1",
            name: "Stage",
            places: [{ id: "p1", name: "Raw material" }],
            transitions: [unreadable("t1", "Consume")],
          },
        ],
      }),
    ).toBe(
      "1 piece of code still reads a former name and was left as written, in `Consume` of component `Stage`.",
    );
  });

  test("names the transition whose places shared a name, and says what to check", () => {
    expect(
      message({
        places: [
          { id: "p1", name: "Queue" },
          { id: "p2", name: "Queue" },
        ],
        transitions: [
          {
            id: "t1",
            name: "Serve",
            inputArcs: [{ placeId: "p1" }, { placeId: "p2" }],
            outputArcs: [],
            lambdaCode: "return input.Queue.count > 0;",
          },
        ],
      }),
    ).toBe(
      "1 piece of code still reads a former name and was left as written, in `Serve`. Where two objects shared a name, check which of them the code means.",
    );
  });

  test("points to Diagnostics for a shared name neither object kept", () => {
    expect(
      message({
        places: [
          { id: "p1", name: "waiting line" },
          { id: "p2", name: "waiting line" },
        ],
        transitions: [
          {
            id: "t1",
            name: "Serve",
            inputArcs: [{ placeId: "p1" }, { placeId: "p2" }],
            outputArcs: [],
            lambdaCode: 'return input["waiting line"].count > 0;',
          },
        ],
      }),
    ).toBe(
      "1 piece of code still reads a former name and was left as written, in `Serve`. The Diagnostics tab lists the errors. Where two objects shared a name, check which of them the code means.",
    );
  });

  test("says both where some code has an error and some reads a shared name", () => {
    expect(
      message({
        places: [
          { id: "p1", name: "Raw material" },
          { id: "p2", name: "Queue" },
          { id: "p3", name: "Queue" },
        ],
        transitions: [
          unreadable("t1", "Consume"),
          {
            id: "t2",
            name: "Serve",
            inputArcs: [{ placeId: "p2" }, { placeId: "p3" }],
            outputArcs: [],
            lambdaCode: "return input.Queue.count > 0;",
          },
        ],
      }),
    ).toBe(
      "2 pieces of code still read a former name and were left as written, in `Consume`, `Serve`. The Diagnostics tab lists the errors. Where two objects shared a name, check which of them the code means.",
    );
  });
});
