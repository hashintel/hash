import * as v from "valibot";
import { expect, test, vi } from "vitest";

import { brunchSignals } from "../../constants";
import { ledgerAppendSchema } from "./append";
import { prepareAppend, type LedgerHistoryMessage } from "./commits";
import {
  listsChange,
  unexplainedChangesOf,
  type UnexplainedChanges,
} from "./net-change-coverage";
import {
  turnEndUnexplainedChanges,
  unexplainedChangesMessage,
} from "./turn-end-check";

import type { NetElement } from "../../hosts/petrinaut/net-element-lookup";
import type { RecordedNetChange } from "../../hosts/petrinaut/recorded-net-changes";

const conversions = vi.hoisted(() => ({ count: 0 }));

vi.mock("@hashintel/petrinaut-core", async (importOriginal) => {
  const core =
    await importOriginal<typeof import("@hashintel/petrinaut-core")>();
  return {
    ...core,
    toPetrinautId: (id: string) => {
      conversions.count += 1;
      return core.toPetrinautId(id);
    },
    canonicalizeArcId: (arcId: string) => {
      conversions.count += 1;
      return core.canonicalizeArcId(arcId);
    },
  };
});

const smaller = 2_000;
const larger = 16_000;

/** The ID conversions a call makes, with its result. */
const counted = <Result>(run: () => Result) => {
  conversions.count = 0;
  const result = run();
  return { result, conversions: conversions.count };
};

const indices = (size: number) => Array.from({ length: size }, (_, i) => i);

const changed = (
  element: NetElement,
  extra: Partial<RecordedNetChange> = {},
): RecordedNetChange => ({
  element,
  change: "added",
  toolCallId: `call-${element.kind}-${element.id}`,
  operation: "add",
  revision: "r2",
  turn: { id: "user-1", excerpt: "user-1" },
  ...extra,
});

const coveredBy = (
  list: UnexplainedChanges,
  changes: readonly RecordedNetChange[],
) => {
  const listed = listsChange(list);
  return changes.map((change) => listed(change));
};

const serve = { kind: "transition", id: "serve", name: "Serve" } as const;
const order = { kind: "type", id: "order", name: "Order" } as const;

/** Changes the list covers, and one under the same parent it does not. */
const childrenOf = (
  parent: NetElement,
  kind: "arc" | "typeElement",
  size: number,
) => {
  const child = (id: string) => changed({ kind, id }, { parent });
  const listedChanges = indices(size).map((i) => child(`${kind}-${i}`));
  return {
    list: unexplainedChangesOf(listedChanges),
    changes: [...listedChanges, child(`${kind}-unlisted`)],
  };
};

const expectLinear = (
  measure: (size: number) => { conversions: number },
): void => {
  const atSmaller = measure(smaller).conversions;
  const atLarger = measure(larger).conversions;
  expect(atSmaller).toBeGreaterThan(0);
  expect(atLarger / atSmaller).toBeLessThanOrEqual(10);
};

test("matching arcs listed under their transition costs conversions in proportion to them", () => {
  const measure = (size: number) => {
    const { list, changes } = childrenOf(serve, "arc", size);
    const run = counted(() => coveredBy(list, changes));
    expect(run.result.slice(0, size).every(Boolean)).toBe(true);
    expect(run.result.at(-1)).toBe(false);
    return run;
  };
  expectLinear(measure);
});

test("matching type elements listed under their type costs conversions in proportion to them", () => {
  const measure = (size: number) => {
    const { list, changes } = childrenOf(order, "typeElement", size);
    const run = counted(() => coveredBy(list, changes));
    expect(run.result.slice(0, size).every(Boolean)).toBe(true);
    expect(run.result.at(-1)).toBe(false);
    return run;
  };
  expectLinear(measure);
});

test("matching changed places against a list of as many entries costs conversions in proportion to them", () => {
  const measure = (size: number) => {
    const listedChanges = indices(size).map((i) =>
      changed({ kind: "place", id: `place-${i}` }),
    );
    const list = unexplainedChangesOf(listedChanges);
    const run = counted(() =>
      coveredBy(list, [
        ...listedChanges,
        changed({ kind: "place", id: "place-unlisted" }),
      ]),
    );
    expect(run.result.slice(0, size).every(Boolean)).toBe(true);
    expect(run.result.at(-1)).toBe(false);
    return run;
  };
  expectLinear(measure);
});

const user = (id: string, text: string): LedgerHistoryMessage => ({
  id,
  role: "user",
  purpose: "user",
  parts: [{ type: "text", text }],
});
const assistant = (
  id: string,
  parts: readonly unknown[],
): LedgerHistoryMessage => ({
  id,
  role: "assistant",
  purpose: "assistant",
  parts,
});

/** A net of `size` places, with an arc from each into one transition when `withArcs` holds. */
const servingNet = (size: number, withArcs: boolean) => ({
  places: indices(size).map((i) => ({
    id: `place-${i}`,
    name: `place-${i}`,
    colorId: null,
    dynamicsEnabled: false,
  })),
  transitions: [
    {
      id: "serve",
      name: "Serve",
      inputArcs: withArcs
        ? indices(size).map((i) => ({
            endpoint: { kind: "place", placeId: `place-${i}` },
            weight: 1,
            type: "standard",
          }))
        : [],
      outputArcs: [],
      lambdaType: "predicate",
      lambdaCode: "return true;",
      transitionKernelCode: "",
    },
  ],
  types: [],
  parameters: [],
  differentialEquations: [],
});

/** A turn that adds `size` arcs under one transition in one call. */
const arcsAdded = (size: number): LedgerHistoryMessage[] => [
  user("user-1", "Every place feeds the desk."),
  assistant("assistant-1", [
    {
      type: "dynamic-tool",
      toolName: "getLatestNetDefinition",
      toolCallId: "read-r1",
      state: "output-available",
      input: {},
      output: {
        brunchBrowserResult: true,
        output: { title: "Net", definition: servingNet(size, false) },
        metadata: { documentRevision: { before: "r1" } },
      },
    },
    {
      type: "dynamic-tool",
      toolName: "addArc",
      toolCallId: "add-arcs",
      state: "output-available",
      input: {},
      output: {
        brunchBrowserResult: true,
        output: { applied: true, title: "addArc" },
        metadata: {
          documentRevision: { before: "r1", after: "r2" },
          readBack: servingNet(size, true),
        },
      },
    },
  ]),
];

const unexplainedArcsOf = (list: UnexplainedChanges | undefined) =>
  list?.flatMap((entry) => ("arcIds" in entry ? (entry.arcIds ?? []) : []))
    .length;

test("a turn that ends again after reporting its arcs reports nothing, at a cost in proportion to them", () => {
  const measure = (size: number) => {
    const turn = arcsAdded(size);
    const list = turnEndUnexplainedChanges({ messages: turn });
    expect(unexplainedArcsOf(list)).toBe(size);
    if (list === undefined) throw new Error("Nothing to report.");
    const signal = unexplainedChangesMessage(list);
    const run = counted(() =>
      turnEndUnexplainedChanges({
        messages: [
          ...turn,
          {
            id: "signal-1",
            role: "system",
            purpose: "dispatch",
            signal: { tagName: brunchSignals.unexplainedChanges },
            parts: [{ type: "text", text: signal.body }],
          },
        ],
      }),
    );
    expect(run.result).toBeUndefined();
    return run;
  };
  expectLinear(measure);
});

test("a turn whose commit's receipt lists its arcs reports nothing, at a cost in proportion to them", () => {
  const measure = (size: number) => {
    const turn = arcsAdded(size);
    const [opening, response] = turn;
    if (opening === undefined || response === undefined)
      throw new Error("The turn has no response.");
    const written = [
      [
        "entity/create",
        {
          name: "Desk",
          kind: "location",
          origin: "stated",
          status: "confirmed",
        },
      ],
    ];
    const pending = {
      type: "dynamic-tool",
      toolName: "ledger_commit",
      toolCallId: "ledger-1",
      state: "input-available",
      input: { entries: written, endTurn: true },
    };
    const withPending = { ...response, parts: [...response.parts, pending] };
    const output = prepareAppend({
      history: { messages: [opening, withPending] },
      toolCallId: "ledger-1",
      entries: v.parse(ledgerAppendSchema, { entries: written }).entries,
    });
    const receipt = { ...pending, state: "output-available", output };
    expect(
      unexplainedArcsOf(
        (output as { unexplainedChanges?: UnexplainedChanges })
          .unexplainedChanges,
      ),
    ).toBe(size);
    const run = counted(() =>
      turnEndUnexplainedChanges({
        messages: [
          opening,
          { ...response, parts: [...response.parts, receipt] },
        ],
      }),
    );
    expect(run.result).toBeUndefined();
    return run;
  };
  expectLinear(measure);
});
