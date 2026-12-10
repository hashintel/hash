import { describe, expect, test } from "vitest";

import {
  noShortElementIds,
  shortElementIdsOf,
  withElementsOf,
} from "./short-element-ids";

import type { NetStructure } from "./net-readers";

const netOf = (parts: Record<string, unknown>): NetStructure =>
  ({
    places: [],
    transitions: [],
    types: [],
    differentialEquations: [],
    parameters: [],
    ...parts,
  }) as unknown as NetStructure;

const place = (id: string) => ({ id, name: `place ${id}` });
const transition = (id: string, placeId?: string) => ({
  id,
  name: `transition ${id}`,
  inputArcs:
    placeId === undefined
      ? []
      : [{ endpoint: { kind: "place", placeId }, weight: 1, type: "standard" }],
  outputArcs: [],
});

const first = "804f5a1e-0000-4000-8000-000000000001";
const sharesFour = "804f9b2c-0000-4000-8000-000000000002";
const sharesFive = "804f9b77-0000-4000-8000-000000000003";
const other = "622c0d3a-0000-4000-8000-000000000004";

describe("shortElementIdsOf", () => {
  test("gives every element at least four characters", () => {
    const assigned = withElementsOf(noShortElementIds, {
      net: netOf({ places: [place(first)], transitions: [transition(other)] }),
      source: "read-1",
    });
    expect(assigned.shortOf(first)).toBe("804f");
    expect(assigned.shortOf(other)).toBe("622c");
    expect(assigned.storedOf("804f")).toBe(first);
    expect(assigned.storedOf("622c")).toBe(other);
    expect(assigned.sourceOf(first)).toBe("read-1");
  });

  test("gives a later ID sharing an earlier prefix the longer prefix, and keeps the earlier one", () => {
    const assigned = shortElementIdsOf([
      { net: netOf({ places: [place(first)] }), source: "read-1" },
      {
        net: netOf({ places: [place(first), place(sharesFour)] }),
        source: "change-1",
      },
      {
        net: netOf({ places: [place(sharesFive)] }),
        source: "change-2",
      },
    ]);
    expect(assigned.shortOf(first)).toBe("804f");
    expect(assigned.shortOf(sharesFour)).toBe("804f9");
    expect(assigned.shortOf(sharesFive)).toBe("804f9b");
    expect(assigned.sourceOf(sharesFour)).toBe("change-1");
  });

  test("never revises an assignment when a further net extends it", () => {
    const before = shortElementIdsOf([
      { net: netOf({ places: [place(sharesFour)] }), source: "read-1" },
    ]);
    const after = withElementsOf(before, {
      net: netOf({ places: [place(first), place(sharesFour)] }),
      source: "read-2",
    });
    expect(after.shortOf(sharesFour)).toBe("804f");
    expect(after.shortOf(first)).toBe("804f5");
    expect(before.shortOf(first)).toBeUndefined();
  });

  test("keeps a removed element's short ID and gives it to no other", () => {
    const assigned = shortElementIdsOf([
      { net: netOf({ places: [place(first)] }), source: "read-1" },
      { net: netOf({ places: [] }), source: "removal" },
      { net: netOf({ places: [place(sharesFour)] }), source: "change" },
    ]);
    expect(assigned.shortOf(first)).toBe("804f");
    expect(assigned.storedOf("804f")).toBe(first);
    expect(assigned.shortOf(sharesFour)).toBe("804f9");
  });

  test("gives the same assignment for the same results in the same order", () => {
    const results = [
      {
        net: netOf({ places: [place(sharesFive), place(first)] }),
        source: "a",
      },
      { net: netOf({ places: [place(sharesFour)] }), source: "b" },
    ];
    const once = shortElementIdsOf(results);
    const again = shortElementIdsOf(results);
    for (const id of [first, sharesFour, sharesFive])
      expect(again.shortOf(id)).toBe(once.shortOf(id));
  });

  test("walks kinds in netElementKinds order, so a transition listed first in a read still follows the places", () => {
    const assigned = withElementsOf(noShortElementIds, {
      net: netOf({
        transitions: [transition(sharesFour)],
        places: [place(first)],
      }),
      source: "read",
    });
    expect(assigned.shortOf(first)).toBe("804f");
    expect(assigned.shortOf(sharesFour)).toBe("804f9");
  });

  test("covers components and type elements, and gives an arc none of its own", () => {
    const typeId = "aaaa0000-0000-4000-8000-000000000001";
    const elementId = "bbbb0000-0000-4000-8000-000000000001";
    const componentId = "cccc0000-0000-4000-8000-000000000001";
    const componentPlace = "dddd0000-0000-4000-8000-000000000001";
    const assigned = withElementsOf(noShortElementIds, {
      net: netOf({
        places: [place(first)],
        transitions: [transition(other, first)],
        types: [
          {
            id: typeId,
            name: "Token",
            elements: [{ elementId, name: "x", type: "real" }],
          },
        ] as never,
        components: [
          {
            ...netOf({ places: [place(componentPlace)] }),
            id: componentId,
            name: "Component",
          },
        ] as never,
      }),
      source: "read",
    });
    expect(assigned.shortOf(typeId)).toBe("aaaa");
    expect(assigned.shortOf(elementId)).toBe("bbbb");
    expect(assigned.shortOf(componentId)).toBe("cccc");
    expect(assigned.shortOf(componentPlace)).toBe("dddd");
    expect(assigned.storedOf("$A_place")).toBeUndefined();
  });
});

describe("a stored ID without the UUID shape", () => {
  test("gets no short ID, beside a UUID that gets one as before", () => {
    const forged = "e137-not-a-uuid";
    const assigned = withElementsOf(noShortElementIds, {
      net: netOf({ places: [place(forged), place(first)] }),
      source: "read",
    });
    expect(assigned.shortOf(forged)).toBeUndefined();
    expect(assigned.sourceOf(forged)).toBeUndefined();
    for (const written of ["e137", "e137-", forged])
      expect(assigned.storedOf(written)).toBeUndefined();
    expect(assigned.shortOf(first)).toBe("804f");
  });

  test("that reads as a UUID's short ID leaves that short ID naming the UUID", () => {
    const forged = "e137";
    const stored = "e1370000-0000-4000-8000-000000000001";
    for (const places of [
      [place(forged), place(stored)],
      [place(stored), place(forged)],
    ]) {
      const assigned = withElementsOf(noShortElementIds, {
        net: netOf({ places }),
        source: "read",
      });
      expect(assigned.shortOf(forged)).toBeUndefined();
      expect(assigned.shortOf(stored)).toBe("e137");
      expect(assigned.storedOf("e137")).toBe(stored);
    }
  });
});

describe("the work of an assignment", () => {
  // Many times what the work takes, so a loaded machine is unlikely to fail
  // it: the assignments below take tens of milliseconds, and a search that is
  // not bounded by the UUID's length takes over ten seconds on the forged net.
  const generousBoundMs = 3_000;

  const timed = <T>(run: () => T): { result: T; elapsedMs: number } => {
    const started = performance.now();
    const result = run();
    return { result, elapsedMs: performance.now() - started };
  };

  test("over UUIDs sharing their first 24 characters gives each a unique short ID under 36 characters", () => {
    const count = 20_000;
    const shared = "804f5a1e-0000-4000-8000-";
    // Multiplying by an odd constant permutes the 48-bit suffixes, so they
    // differ early rather than counting up from zero.
    const suffixSpace = 2n ** 48n;
    const ids = Array.from(
      { length: count },
      (_, index) =>
        `${shared}${((BigInt(index) * 0x9e3779b97f4an + 1n) % suffixSpace)
          .toString(16)
          .padStart(12, "0")}`,
    );
    expect(new Set(ids).size).toBe(count);
    const { result: assigned, elapsedMs } = timed(() =>
      withElementsOf(noShortElementIds, {
        net: netOf({ places: ids.map(place) }),
        source: "read",
      }),
    );
    const shorts = ids.map((id) => assigned.shortOf(id) ?? "");
    expect(new Set(shorts).size).toBe(count);
    for (const [index, id] of ids.entries())
      expect(assigned.storedOf(shorts[index] ?? "")).toBe(id);
    expect(Math.max(...shorts.map((short) => short.length))).toBeLessThan(36);
    expect(elapsedMs).toBeLessThan(generousBoundMs);
  });

  test("over a net read's IDs that share a 4,000-character prefix gives none a short ID", () => {
    // A net read comes from the browser, so its IDs can be anything: here ID
    // `index` shares its first 4 + `index` characters with every later one.
    const count = 4_000;
    const ids = Array.from(
      { length: count },
      (_, index) => `${"a".repeat(4 + index)}b`,
    );
    const { result: assigned, elapsedMs } = timed(() =>
      withElementsOf(noShortElementIds, {
        net: netOf({ places: ids.map(place) }),
        source: "read",
      }),
    );
    for (const id of ids) expect(assigned.shortOf(id)).toBeUndefined();
    expect(elapsedMs).toBeLessThan(generousBoundMs);
  }, 60_000);
});
