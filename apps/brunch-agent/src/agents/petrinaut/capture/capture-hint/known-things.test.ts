import { describe, expect, test } from "vitest";

import {
  type KnownThing,
  matchedNameChars,
  matchKnownNames,
  nameMatchers,
  readKnownThings,
} from "./known-things.ts";

import type { FlueConversationSnapshot } from "@flue/sdk";

const entity = (id: string, name: string, kind = "thing"): KnownThing => ({
  id,
  name,
  kind,
  source: "ledger",
});
const element = (id: string, name: string, kind = "place"): KnownThing => ({
  id,
  name,
  kind,
  source: "net",
});

const namesIn = (text: string, known: readonly KnownThing[]) =>
  matchKnownNames(text, nameMatchers(known)).map(({ id }) => id);

describe("matching known names", () => {
  test("links a whole name that picks out one known thing, ignoring case", () => {
    expect(
      namesIn("The pump should stop at 5.4 m.", [
        entity("e4", "Pump"),
        entity("e5", "Reservoir"),
      ]),
    ).toEqual(["e4"]);
  });

  test("links a name written in capitals that change case to other letters", () => {
    expect(
      namesIn("The KILIÇ PUMP trips at 5 m.", [entity("e1", "Kılıç pump")]),
    ).toEqual(["e1"]);
  });

  test("links nothing when the name is shared by two entities", () => {
    expect(
      namesIn("The pump should stop.", [
        entity("e4", "Pump"),
        entity("e9", "pump"),
      ]),
    ).toEqual([]);
  });

  test("links nothing for part of a name, or a name inside a longer word", () => {
    expect(
      namesIn("The cut-out is set low; the pumps run.", [
        entity("e6", "Pump cut-out level"),
        entity("e4", "Pump"),
      ]),
    ).toEqual([]);
  });

  test("a name inside a longer matched name counts once, as the longer one", () => {
    expect(
      namesIn("Pump cut-out level is 5.4 m.", [
        entity("e6", "Pump cut-out level"),
        entity("e4", "Pump"),
      ]),
    ).toEqual(["e6"]);
  });

  test("when an entity and a net element share a name, shows the entity", () => {
    expect(
      namesIn("Reservoir is full.", [
        element("8c0e", "Reservoir"),
        entity("e5", "Reservoir"),
      ]),
    ).toEqual(["e5"]);
  });

  test("links a net element no entity shares a name with", () => {
    expect(
      namesIn("Refill starts at night.", [
        element("1a2b", "Refill", "transition"),
      ]),
    ).toEqual(["1a2b"]);
  });

  test("links a net element by the words of its PascalCase or snake_case name", () => {
    expect(
      namesIn(
        "Tank 3 fills slowly; the reservoir level and arrival rate rise.",
        [
          element("p3", "Tank3"),
          element("p1", "ReservoirLevel"),
          element("k1", "arrival_rate", "parameter"),
        ],
      ),
    ).toEqual(["p3", "p1", "k1"]);
  });

  test("links a net element whose name has a digit after a letter, written with or without a space", () => {
    expect(namesIn("CO2 level", [element("k1", "co2_level")])).toEqual(["k1"]);
    expect(namesIn("CO 2 level", [element("k1", "co2_level")])).toEqual(["k1"]);
    expect(namesIn("CO2 level", [element("p1", "CO2Level")])).toEqual(["p1"]);
    expect(namesIn("Tank3 fills", [element("p3", "Tank3")])).toEqual(["p3"]);
    expect(namesIn("Tank 3 fills", [element("p3", "Tank3")])).toEqual(["p3"]);
    expect(
      namesIn("storage m3 per m", [element("k2", "storage_m3_per_m")]),
    ).toEqual(["k2"]);
  });

  test("links a net element once when both forms of its name appear", () => {
    expect(
      matchKnownNames(
        "Tank3 fills, then Tank 3 drains.",
        nameMatchers([element("p3", "Tank3")]),
      ),
    ).toEqual([element("p3", "Tank3")]);
  });

  test("links a net element named in one word", () => {
    expect(namesIn("The pump trips.", [element("t1", "Pump")])).toEqual(["t1"]);
  });

  test("links no net element whose words appear apart or in another order", () => {
    expect(
      namesIn("The level of the reservoir and the rate of arrival.", [
        element("p1", "ReservoirLevel"),
        element("k1", "arrival_rate", "parameter"),
      ]),
    ).toEqual([]);
    expect(
      namesIn("The level reservoir.", [element("p1", "ReservoirLevel")]),
    ).toEqual([]);
  });

  test("splits only net elements' names, not Ledger entities'", () => {
    expect(
      namesIn("The reservoir level rose.", [entity("e1", "ReservoirLevel")]),
    ).toEqual([]);
  });

  test("counts a net element's name by the words it is matched as", () => {
    expect(matchedNameChars([element("p1", "ReservoirLevel")])).toBe(
      "reservoir level".length,
    );
    expect(matchedNameChars([element("p3", "Tank3")])).toBe(
      "tank3".length + "tank 3".length,
    );
  });

  test("one name's matches do not overlap, so a name past the first match still counts", () => {
    expect(namesIn("a a a", [entity("e1", "a a"), entity("e2", "a")])).toEqual([
      "e1",
      "e2",
    ]);
  });

  test("a run of whitespace in the message stands for the space in a name", () => {
    expect(
      namesIn("The Pump \n  cut-out level is set.", [
        entity("e6", "Pump cut-out level"),
      ]),
    ).toEqual(["e6"]);
  });

  test("a name with a letter outside the Basic Multilingual Plane matches whole", () => {
    expect(
      namesIn("𝔄 pump and 𝔄𝔄 pump", [
        entity("e1", "𝔄 pump"),
        entity("e2", "pump"),
      ]),
    ).toEqual(["e1", "e2"]);
  });

  test("with nothing known, links nothing", () => {
    expect(namesIn("The pump should stop.", [])).toEqual([]);
  });
});

const recordedCommit = (entries: unknown[], ids: string[]) => ({
  type: "dynamic-tool",
  toolName: "ledger_commit",
  toolCallId: "commit-1",
  state: "output-available",
  input: { entries, endTurn: true },
  output: { status: "recorded", commitId: "commit-1", revision: 1, ids },
});

/** Only the fields the Ledger fold and the net lookup read. */
const snapshot = (messages: readonly unknown[]) =>
  ({ messages }) as unknown as FlueConversationSnapshot;

describe("readKnownThings", () => {
  test("an empty Ledger and no net know nothing", () => {
    expect(
      readKnownThings(
        snapshot([
          { id: "u1", role: "user", parts: [{ type: "text", text: "Hello." }] },
        ]),
      ),
    ).toEqual([]);
  });

  test("folds the Ledger's committed entities by id, name and kind", () => {
    expect(
      readKnownThings(
        snapshot([
          {
            id: "u1",
            role: "user",
            parts: [{ type: "text", text: "A pump." }],
          },
          {
            id: "a1",
            role: "assistant",
            parts: [
              recordedCommit(
                [
                  [
                    "entity/create",
                    {
                      name: "Pump",
                      kind: "resource",
                      origin: "stated",
                      status: "confirmed",
                    },
                  ],
                ],
                ["e1"],
              ),
            ],
          },
        ]),
      ),
    ).toEqual([{ id: "e1", name: "Pump", kind: "resource", source: "ledger" }]);
  });
});
