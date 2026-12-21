/**
 * A plain Node consumer of `@hashintel/brunch-agent/agent/basis`, as a
 * Node-only host such as the HASH agent server would write one: checked with
 * NodeNext resolution and no DOM, and run by Node itself, which loads the
 * built package by its name. `agent-basis-export.test.ts` does both.
 */
import {
  mayShowNet,
  netResultView,
  type NetResultView,
} from "@hashintel/brunch-agent/agent/basis";

type IsAny<Type> = 0 extends 1 & Type ? true : false;
type ChangeView = Extract<NetResultView, { kind: "change" }>;

// Fails to compile if the entry's types collapse to `any`.
const viewIsTyped: IsAny<NetResultView> = false;
const readBackIsTyped: IsAny<ChangeView["readBack"]> = false;
const placesAreTyped: IsAny<ChangeView["readBack"]["places"][number]> = false;

const readBack: unknown = {
  title: "Net",
  places: [{ id: "place-1", name: "Queue" }],
  transitions: [],
};

const read = netResultView("readNetStructure", {
  documentRevision: { before: "revision-1" },
});
const change = netResultView("addPlace", {
  documentRevision: { before: "revision-1", after: "revision-2" },
  readBack,
});

const describeView = (view: NetResultView | undefined) => {
  if (view === undefined) return { kind: "nothing" } as const;
  if (view.kind === "read") {
    // @ts-expect-error A read carries no read-back.
    const missing: unknown = view.readBack;
    return { kind: view.kind, revision: view.revision, missing };
  }
  const placeNames: string[] = view.readBack.places.map((place) => place.name);
  return { kind: view.kind, revision: view.revision, placeNames };
};

// @ts-expect-error No field of that name.
const nonexistent: unknown = change?.issuedEntry;

process.stdout.write(
  JSON.stringify({
    resolved: import.meta.resolve("@hashintel/brunch-agent/agent/basis"),
    typed: [viewIsTyped, readBackIsTyped, placesAreTyped],
    mayShowNet: {
      read: mayShowNet("readNetStructure"),
      change: mayShowNet("addPlace"),
      hashGuide: mayShowNet("petrinaut_read_guide"),
    },
    read: describeView(read),
    change: describeView(change),
    changeWithoutReadBack: describeView(
      netResultView("addPlace", {
        documentRevision: { before: "revision-1", after: "revision-2" },
      }),
    ),
    nonexistent,
  }),
);
