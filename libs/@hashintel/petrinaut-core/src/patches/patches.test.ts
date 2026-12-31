import { describe, expect, it } from "vitest";

import * as examples from "../examples";
import { normalizeSDCPN } from "../file-format/sdcpn-input";
import {
  applicablePatches,
  applyPatches,
  diffNets,
  editNet,
  invertPatches,
  writePatches,
} from "./index";

import type { Component, SDCPN } from "../types/sdcpn";

const net = (): SDCPN =>
  normalizeSDCPN({
    places: [
      { id: "a", name: "A", x: 0, y: 0 },
      { id: "b", name: "B", x: 1, y: 0 },
      { id: "c", name: "C", x: 2, y: 0 },
    ],
    transitions: [
      {
        id: "t",
        name: "T",
        x: 0,
        y: 1,
        inputArcs: [{ placeId: "a" }, { placeId: "b" }],
        outputArcs: [{ placeId: "c" }],
      },
    ],
  });

const idOf = (document: SDCPN, name: string): string =>
  document.places.find((place) => place.name === name)!.id;

const names = (document: SDCPN): string[] =>
  document.places.map(({ name }) => name);

const copy = <Value>(value: Value): Value =>
  JSON.parse(JSON.stringify(value)) as Value;

describe("editNet", () => {
  it("names a field by the id of what holds it", () => {
    const before = net();
    const patches = editNet(before, (draft) => {
      draft.places[1]!.x = 40;
    });

    expect(patches).toEqual([
      {
        op: "replace",
        path: ["places", idOf(before, "B"), "x"],
        previous: 1,
        value: 40,
      },
    ]);
    expect(before.places[1]!.x).toBe(1);
  });

  it("finds the one item that changed in a list replaced whole", () => {
    const before = net();
    const patches = editNet(before, (draft) => {
      draft.places = draft.places.filter(({ name }) => name !== "B");
    });

    expect(patches).toEqual([
      {
        op: "remove",
        path: ["places", idOf(before, "B")],
        value: before.places[1],
        index: 1,
      },
    ]);
  });

  it("names an arc by the place it is attached to", () => {
    const before = net();
    const patches = editNet(before, (draft) => {
      draft.transitions[0]!.inputArcs[1]!.weight = 3;
    });

    expect(patches).toEqual([
      {
        op: "replace",
        path: [
          "transitions",
          before.transitions[0]!.id,
          "inputArcs",
          `place:${idOf(before, "B")}`,
          "weight",
        ],
        previous: 1,
        value: 3,
      },
    ]);
  });

  it("moves an item with one patch", () => {
    const before = net();
    const patches = editNet(before, (draft) => {
      draft.places.push(draft.places.shift()!);
    });

    expect(patches).toEqual([
      { op: "move", path: ["places", idOf(before, "A")], from: 0, to: 2 },
    ]);
  });

  it("treats a key set to undefined as removed", () => {
    const before = applyPatches(
      net(),
      editNet(net(), (draft) => {
        draft.places[0]!.visualizerCode = "code";
      }),
    );
    const patches = editNet(before, (draft) => {
      draft.places[0]!.visualizerCode = undefined;
    });

    expect(patches).toMatchObject([{ op: "remove", value: "code" }]);
    expect("visualizerCode" in applyPatches(before, patches).places[0]!).toBe(
      false,
    );
  });

  it("holds none of the objects the edit put in the net", () => {
    const added = { ...net().places[0]!, id: "new", name: "New" };
    const patches = editNet(net(), (draft) => {
      draft.places.push(added);
    });
    added.name = "Changed later";

    expect(patches).toMatchObject([{ op: "add", value: { name: "New" } }]);
  });

  it("names a row of a scenario by its position", () => {
    const before: SDCPN = {
      ...net(),
      scenarios: [
        {
          id: "s",
          name: "S",
          scenarioParameters: [],
          parameterOverrides: {},
          initialState: { type: "per_place", content: { a: [[1], [2]] } },
        },
      ],
    };
    const path = ["scenarios", "s", "initialState", "content", "a"];
    const rowsOf = (draft: SDCPN) =>
      (draft.scenarios![0]!.initialState.content as { a: number[][] }).a;

    expect(
      editNet(before, (draft) => {
        rowsOf(draft)[1]![0] = 5;
      }),
    ).toEqual([
      { op: "replace", path: [...path, 1, 0], previous: 2, value: 5 },
    ]);
    const addRow = editNet(before, (draft) => {
      rowsOf(draft).splice(1, 0, [3], [4]);
    });
    expect(addRow).toEqual([
      { op: "add", path: [...path, 1], value: [3], index: 1 },
      { op: "add", path: [...path, 2], value: [4], index: 2 },
    ]);

    const longer = applyPatches(before, addRow);
    expect(rowsOf(longer)).toEqual([[1], [3], [4], [2]]);
    const undo = applicablePatches(longer, invertPatches(addRow), longer);
    expect(applyPatches(longer, undo)).toEqual(before);
    const redo = applicablePatches(before, invertPatches(undo), before);
    expect(applyPatches(before, redo)).toEqual(longer);
  });
});

describe("applyPatches", () => {
  it("shares what the patches do not reach", () => {
    const before = net();
    const after = applyPatches(
      before,
      editNet(before, (draft) => {
        draft.places[1]!.x = 40;
      }),
    );

    expect(after.places[1]!.x).toBe(40);
    expect(after.places[0]).toBe(before.places[0]);
    expect(after.transitions).toBe(before.transitions);
  });

  it("finds an item wherever it is by now", () => {
    const before = net();
    const rename = editNet(before, (draft) => {
      draft.places[2]!.title = "Last";
    });
    const reordered = { ...before, places: before.places.toReversed() };

    expect(applyPatches(reordered, rename).places[0]!.title).toBe("Last");
  });

  it("throws for an item the net does not hold", () => {
    const before = net();
    const edit = editNet(before, (draft) => {
      draft.places[0]!.x = 9;
    });

    expect(() => applyPatches({ ...before, places: [] }, edit)).toThrow(
      "The net should hold something at",
    );
  });

  it("refuses a path through a prototype", () => {
    expect(() =>
      applyPatches(net(), [
        { op: "add", path: ["__proto__", "polluted"], value: true },
      ]),
    ).toThrow("prototype");
  });
});

describe("writePatches", () => {
  it("hands the edits of a text to a store that merges texts, with where it is now", () => {
    const before = net();
    before.transitions[0]!.lambdaCode = "return 1;";
    const texts: unknown[] = [];
    writePatches(
      copy(before),
      editNet(before, (draft) => {
        draft.transitions[0]!.lambdaCode = "return 1 / 2;";
        draft.transitions[0]!.name = "Renamed";
      }),
      (path, edits) => texts.push([path, edits]),
    );

    expect(texts).toEqual([
      [
        ["transitions", 0, "lambdaCode"],
        [{ index: 8, removed: "", inserted: " / 2" }],
      ],
    ]);
  });
});

describe("applicablePatches", () => {
  it("leaves out what somebody else changed since", () => {
    const before = net();
    const edit = editNet(before, (draft) => {
      draft.places[0]!.x = 10;
      draft.places[1]!.x = 11;
    });
    const mine = applyPatches(before, edit);
    const theirs = applyPatches(
      mine,
      editNet(mine, (draft) => {
        draft.places[0]!.x = 99;
      }),
    );
    const undone = applyPatches(
      theirs,
      applicablePatches(theirs, invertPatches(edit), mine),
    );

    expect(undone.places.map(({ x }) => x)).toEqual([99, 1, 2]);
  });

  it("does not bring back an item inside one that is gone", () => {
    const before = net();
    const removeArc = editNet(before, (draft) => {
      draft.transitions[0]!.inputArcs.splice(0, 1);
    });
    const withoutTransition = { ...before, transitions: [] };

    expect(
      applicablePatches(
        withoutTransition,
        invertPatches(removeArc),
        applyPatches(before, removeArc),
      ),
    ).toEqual([]);
  });

  it("takes a component for the same with and without its empty lists", () => {
    const before = { ...net(), components: [] };
    const oven = { ...net(), id: "oven", name: "Oven" };
    const addComponent = editNet(before, (draft) => {
      draft.components!.push(oven);
    });
    const holding = (lists: Partial<Component>) =>
      applicablePatches(
        { ...before, components: [{ ...oven, ...lists }] },
        invertPatches(addComponent),
        applyPatches(before, addComponent),
      );

    expect(holding({ componentInstances: [], fusions: [] })).toHaveLength(1);
    expect(holding({ fusions: [{ id: "f", members: [] }] })).toEqual([]);
  });

  it("moves the edits of a text with what somebody else typed in it", () => {
    const before = net();
    before.transitions[0]!.lambdaCode = "return 1;";
    const path = ["transitions", before.transitions[0]!.id, "lambdaCode"];
    const edit = editNet(before, (draft) => {
      draft.transitions[0]!.lambdaCode = "return 12;";
    });
    const mine = applyPatches(before, edit);
    const undoOn = (text: string) =>
      applicablePatches(
        applyPatches(mine, [
          { op: "replace", path, previous: "return 12;", value: text },
        ]),
        invertPatches(edit),
        mine,
      );

    expect(undoOn("// slow\nreturn 12;")).toEqual([
      { op: "text", path, edits: [{ index: 16, removed: "2", inserted: "" }] },
    ]);
    expect(undoOn("return 13;")).toEqual([]);
  });

  it("moves no edit of a text found by its position in a list", () => {
    const rows = (...expressions: string[]) =>
      ({
        ...net(),
        scenarios: [
          {
            id: "s",
            name: "S",
            initialState: {
              content: expressions.map((expression) => ({ expression })),
            },
          },
        ],
      }) as unknown as SDCPN;
    const before = rows("rate * 2");
    const edit = diffNets(before, rows("rate * 25"));
    const undo = invertPatches(edit);
    const mine = applyPatches(before, edit);

    expect(edit).toEqual([expect.objectContaining({ op: "text" })]);
    expect(applicablePatches(mine, undo, mine)).toEqual(undo);
    // Somebody else put a row above, so the position is another row's.
    expect(
      applicablePatches(rows("base * 25", "rate * 25"), undo, mine),
    ).toEqual([]);
  });

  it("does not add an item the net has already", () => {
    const before = net();
    const removePlace = editNet(before, (draft) => {
      draft.places.splice(0, 1);
    });

    expect(
      applicablePatches(
        before,
        invertPatches(removePlace),
        applyPatches(before, removePlace),
      ),
    ).toEqual([]);
  });
});

/** Numbers that look random and are the same on every run. */
const seeded = (seed: number) => {
  let state = seed;
  return (below: number): number => {
    state = (state * 1_103_515_245 + 12_345) % 2_147_483_648;
    return Math.floor((state / 2_147_483_648) * below);
  };
};

const textFields = ["code", "description", "expression", "lambdaCode"] as const;

/** Shuffles, removes, duplicates and rewrites parts of the lists of a net. */
const scramble = (document: SDCPN, random: (below: number) => number) => {
  for (const [name, list] of Object.entries(document)) {
    if (!Array.isArray(list) || list.length === 0) {
      continue;
    }
    const items = list as ({ id?: string; name?: string } & {
      [Field in (typeof textFields)[number]]?: string;
    })[];
    for (let round = 0; round < 3; round++) {
      const index = random(items.length);
      const [taken] = items.splice(index, 1);
      if (taken === undefined) {
        break;
      }
      const action = random(4);
      if (action > 0) {
        items.splice(random(items.length + 1), 0, taken);
      }
      if (action > 1 && taken.name !== undefined) {
        taken.name = `${taken.name}${round}`;
      }
      for (const field of textFields) {
        const text = taken[field];
        if (typeof text === "string" && random(2) === 0) {
          const at = random(text.length + 1);
          taken[field] =
            `${text.slice(0, at)}/* ${round} */${text.slice(at + random(6))}`;
        }
      }
      if (action > 2 && taken.id !== undefined) {
        items.splice(random(items.length + 1), 0, {
          ...copy(taken),
          id: `${name}-${round}-${random(1_000_000)}`,
        });
      }
    }
  }
};

describe("the patches of a random edit", () => {
  const nets = Object.values(examples).flatMap((example) =>
    typeof example === "object" && "petriNetDefinition" in example
      ? [normalizeSDCPN(example.petriNetDefinition)]
      : [],
  );

  it.each(nets.map((document, index) => ({ document, index })))(
    "give the edited net, and the former one when inverted: example $index",
    ({ document, index }) => {
      for (let seed = 1; seed <= 20; seed++) {
        const after = copy(document);
        scramble(after, seeded(seed * 7919 + index));
        const patches = diffNets(document, after);
        const applied = applyPatches(document, patches);
        const draft = copy(document);
        writePatches(draft, patches);

        expect(applied).toEqual(after);
        expect(draft).toEqual(after);
        expect(names(applyPatches(applied, invertPatches(patches)))).toEqual(
          names(document),
        );
        expect(applyPatches(applied, invertPatches(patches))).toEqual(document);
        expect(applicablePatches(document, patches, document)).toEqual(patches);
      }
    },
  );
});
