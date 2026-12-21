/**
 * A plain Node consumer of `@hashintel/brunch-agent/agent/basis`, as a
 * Node-only host such as the HASH agent server would write one: checked with
 * NodeNext resolution and no DOM, and run by Node itself, which loads the
 * built package by its name. `agent-basis-export.test.ts` does both.
 */
import {
  basisQueryTarget,
  basisTraceForModel,
  latestNetDefinition,
  mayShowNet,
  netResultView,
  type BasisQueryTarget,
  type NetResultView,
} from "@hashintel/brunch-agent/agent/basis";

type IsAny<Type> = 0 extends 1 & Type ? true : false;
type ChangeView = Extract<NetResultView, { kind: "change" }>;

// Fails to compile if the entry's types collapse to `any`.
const viewIsTyped: IsAny<NetResultView> = false;
const readBackIsTyped: IsAny<ChangeView["readBack"]> = false;
const placesAreTyped: IsAny<ChangeView["readBack"]["places"][number]> = false;
const targetIsTyped: IsAny<
  Extract<BasisQueryTarget, { kind: "found" }>["target"]
> = false;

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

/** A settled result as a host records it, in its own type. */
interface IssuedCall {
  readonly issuedEntry: number;
  readonly toolName: string;
  readonly output: unknown;
  readonly metadata: unknown;
}
const calls: IssuedCall[] = [
  {
    issuedEntry: 1,
    toolName: "readNetStructure",
    output: { definition: readBack },
    metadata: { documentRevision: { before: "revision-1" } },
  },
  {
    issuedEntry: 2,
    toolName: "addPlace",
    output: { applied: true },
    metadata: {
      documentRevision: { before: "revision-1", after: "revision-2" },
      readBack,
    },
  },
];
const shown = latestNetDefinition(calls);
const issuedEntry: number | undefined = shown?.call.issuedEntry;
// @ts-expect-error The call keeps its own type, which has no such field.
const missingField: unknown = shown?.call.messageIndex;

const twoTypes = {
  ...(readBack as object),
  types: ["order", "package"].map((id) => ({
    id,
    name: id,
    elements: [{ id: "size", name: "size", type: "real" }],
  })),
} as Parameters<typeof basisQueryTarget>[0];
const targetOf = (selected: BasisQueryTarget) =>
  selected.kind === "found"
    ? { kind: selected.kind, element: selected.element }
    : { kind: selected.kind, reason: selected.reason };

process.stdout.write(
  JSON.stringify({
    resolved: import.meta.resolve("@hashintel/brunch-agent/agent/basis"),
    typed: [viewIsTyped, readBackIsTyped, placesAreTyped, targetIsTyped],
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
    latest: {
      issuedEntry,
      revision: shown?.revision,
      sameCall: shown?.call === calls[1],
      missingField,
    },
    target: {
      ambiguous: targetOf(
        basisQueryTarget(twoTypes, { kind: "typeElement", id: "size" }),
      ),
      missing: targetOf(
        basisQueryTarget(twoTypes, { kind: "place", name: "Missing" }),
      ),
      scoped: targetOf(
        basisQueryTarget(twoTypes, {
          kind: "typeElement",
          id: "size",
          typeId: "package",
        }),
      ),
    },
    trace: basisTraceForModel({
      reflections: [],
      obligations: [],
      claims: [],
      entities: [],
      superseded: {},
      turns: [],
      missing: [],
    }),
  }),
);
