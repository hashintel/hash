import { fc, test } from "@fast-check/vitest";
import { enablePatches, produceWithPatches } from "immer";
import { describe, expect, it } from "vitest";

import { applyEdits } from "./apply-edits";
import { Automerge } from "./automerge";

enablePatches();

type Json = Record<string, unknown>;

/** An Automerge document of `before`, and it after the edits that turn it into `after`. */
const viaAutomerge = (before: Json, after: Json) => {
  const base = Automerge.from(before);
  const edited = Automerge.change(base, (doc) =>
    applyEdits(doc, before, after),
  );
  return { base, edited };
};

const item = fc.record(
  {
    id: fc.constantFrom("a", "b", "c", "d", "e"),
    label: fc.string(),
    weight: fc.integer({ min: 0, max: 3 }),
    tags: fc.array(fc.constantFrom("x", "y", "z"), { maxLength: 4 }),
    arcs: fc.array(
      fc.record(
        {
          placeId: fc.constantFrom("p", "q"),
          weight: fc.integer({ min: 1, max: 3 }),
        },
        { noNullPrototype: true },
      ),
      { maxLength: 3 },
    ),
  },
  { requiredKeys: ["id"], noNullPrototype: true },
);
const document = fc.record(
  {
    title: fc.string(),
    // Every id is its item's own: matched by id.
    items: fc.uniqueArray(item, { selector: ({ id }) => id, maxLength: 5 }),
    // Ids may repeat: matched by position.
    rows: fc.array(item, { maxLength: 4 }),
  },
  { noNullPrototype: true },
);

describe("applyEdits", () => {
  test.prop([document, document])(
    "turns one document into another, in an Immer draft and in Automerge",
    (before, after) => {
      const [drafted] = produceWithPatches(before, (draft) =>
        applyEdits(draft, before, after),
      );
      expect(drafted).toEqual(after);
      expect(viaAutomerge(before, after).edited).toEqual(after);
    },
  );

  test.prop([document])("makes no edit to an equal document", (before) => {
    const [, patches] = produceWithPatches(before, (draft) =>
      applyEdits(draft, before, structuredClone(before)),
    );
    expect(patches).toEqual([]);
  });

  const net = {
    places: [
      { id: "queue", name: "Queue", x: 0 },
      { id: "server", name: "Server", x: 100 },
      { id: "done", name: "Done", x: 200 },
    ],
    arcs: [
      { placeId: "queue", weight: 1 },
      { placeId: "server", weight: 1 },
    ],
  };

  it("removes one item of a list and sets one field of another", () => {
    const after = {
      ...net,
      places: [net.places[0]!, { ...net.places[2]!, x: 250 }],
    };
    const { base, edited } = viaAutomerge(net, after);

    expect(
      Automerge.diff(
        edited,
        Automerge.getHeads(base),
        Automerge.getHeads(edited),
      ),
    ).toEqual([
      { action: "del", path: ["places", 1] },
      { action: "put", path: ["places", 1, "x"], value: 250 },
    ]);
  });

  it("leaves alone what the document holds and `before` never had", () => {
    const stored = {
      ...net,
      newerKey: { kept: true },
      places: [
        { ...net.places[0]!, note: "kept" },
        ...net.places.slice(1),
        { id: "retry", name: "Retry", x: 300 },
      ],
    };
    const after = {
      ...net,
      places: [{ ...net.places[0]!, x: 40 }, net.places[2]!],
    };

    const edited = Automerge.change(Automerge.from(stored), (doc) =>
      applyEdits(doc, net, after),
    );

    expect(edited).toEqual({
      ...stored,
      places: [
        { ...stored.places[0]!, x: 40 },
        stored.places[2],
        stored.places[3],
      ],
    });
  });

  it("keeps the fields `before` never had on an item that changed place", () => {
    const stored = {
      ...net,
      places: [{ ...net.places[0]!, note: "kept" }, ...net.places.slice(1)],
    };
    const after = {
      ...net,
      places: [net.places[1]!, net.places[2]!, net.places[0]!],
    };

    const edited = Automerge.change(Automerge.from(stored), (doc) =>
      applyEdits(doc, net, after),
    );

    expect(edited.places).toEqual([
      net.places[1],
      net.places[2],
      { ...net.places[0]!, note: "kept" },
    ]);
  });

  it("does not write over a value of another kind than `before` describes", () => {
    const stored = { ...net, places: "not a list" };
    const after = {
      ...net,
      places: [{ ...net.places[0]!, x: 40 }, ...net.places.slice(1)],
    };

    const edited = Automerge.change(Automerge.from(stored), (doc) =>
      applyEdits(doc, net, after),
    );

    expect(edited.places).toBe("not a list");
  });

  it("merges edits two people made to the same list", () => {
    const base = Automerge.from(net);
    const moved = {
      ...net,
      places: [{ ...net.places[0]!, x: 40 }, ...net.places.slice(1)],
    };
    const added = {
      ...net,
      places: [...net.places, { id: "retry", name: "Retry", x: 300 }],
      arcs: [net.arcs[0]!, { placeId: "server", weight: 2 }],
    };
    const one = Automerge.change(Automerge.clone(base), (doc) =>
      applyEdits(doc, net, moved),
    );
    const other = Automerge.change(Automerge.clone(base), (doc) =>
      applyEdits(doc, net, added),
    );

    expect(Automerge.merge(one, other)).toEqual({
      places: [moved.places[0], ...added.places.slice(1)],
      arcs: added.arcs,
    });
  });
});
