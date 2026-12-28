import { expect, test, vi } from "vitest";

import {
  listsChange,
  unexplainedChangesOf,
  type UnexplainedChanges,
} from "./net-change-coverage";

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
