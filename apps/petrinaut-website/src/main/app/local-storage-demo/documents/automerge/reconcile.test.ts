import { fc, test } from "@fast-check/vitest";
import { enablePatches, produceWithPatches } from "immer";
import { describe, expect, it } from "vitest";

import { Automerge } from "./automerge";
import { reconcile } from "./reconcile";

enablePatches();

type Json = Record<string, unknown>;

/** An Automerge document of `before`, and it after the edits that turn it into `after`. */
const viaAutomerge = (before: Json, after: Json) => {
  const base = Automerge.from(before);
  const edited = Automerge.change(base, (doc) => reconcile(doc, before, after));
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

describe("reconcile", () => {
  test.prop([document, document])(
    "turns one document into another, in an Immer draft and in Automerge",
    (before, after) => {
      const [drafted] = produceWithPatches(before, (draft) =>
        reconcile(draft, before, after),
      );
      expect(drafted).toEqual(after);
      expect(viaAutomerge(before, after).edited).toEqual(after);
    },
  );

  test.prop([document])("makes no edit to an equal document", (before) => {
    const [, patches] = produceWithPatches(before, (draft) =>
      reconcile(draft, before, structuredClone(before)),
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
      reconcile(doc, net, moved),
    );
    const other = Automerge.change(Automerge.clone(base), (doc) =>
      reconcile(doc, net, added),
    );

    expect(Automerge.merge(one, other)).toEqual({
      places: [moved.places[0], ...added.places.slice(1)],
      arcs: added.arcs,
    });
  });
});
