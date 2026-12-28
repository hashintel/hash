import { describe, expect, test } from "vitest";

import {
  basisQueryAmbiguousTypeElementReason,
  basisQueryReasons,
  generatedArcId,
} from "@hashintel/brunch-agent";

import {
  basisQueryTarget,
  basisTraceForModel,
  latestNetDefinition,
  type LatestNetDefinition,
} from "./basis";

import type { LedgerTrace } from "../../../ledger/trace";
import type { NetStructure } from "../../../petrinaut/net-readers";

const netOf = (fields: Record<string, unknown>) =>
  ({
    title: "Net",
    places: [],
    transitions: [],
    types: [],
    parameters: [],
    differentialEquations: [],
    ...fields,
  }) as unknown as NetStructure;

const color = (id: string) => ({
  id,
  name: id,
  elements: [{ id: "size", name: "size", type: "real" }],
});

describe("basisQueryTarget", () => {
  const twoTypes = netOf({ types: [color("order"), color("package")] });

  test("tells a missing element from a type element ambiguous across types", () => {
    expect(basisQueryTarget(undefined, { kind: "place", id: "queue" })).toEqual(
      { kind: "not-found", reason: basisQueryReasons["not-found"] },
    );
    expect(
      basisQueryTarget(twoTypes, { kind: "typeElement", name: "size" }),
    ).toEqual({
      kind: "not-found",
      reason: basisQueryAmbiguousTypeElementReason,
    });
    expect(
      basisQueryTarget(twoTypes, {
        kind: "typeElement",
        id: "size",
        typeId: "invoice",
      }),
    ).toEqual({ kind: "not-found", reason: basisQueryReasons["not-found"] });
    expect(
      basisQueryTarget(twoTypes, {
        kind: "typeElement",
        id: "size",
        typeId: "package",
      }),
    ).toEqual({
      kind: "found",
      target: { id: "size", name: "size", type: "real", typeId: "package" },
      element: { kind: "typeElement", id: "size", typeId: "package" },
    });
  });

  test("finds a constraint on the root net by name", () => {
    const constraint = { id: "capacity", name: "Capacity", expression: "true" };
    expect(
      basisQueryTarget(netOf({ constraints: [constraint] }), {
        kind: "constraint",
        name: "Capacity",
      }),
    ).toEqual({
      kind: "found",
      target: constraint,
      element: { kind: "constraint", id: "capacity" },
    });
  });

  test("finds an arc by its endpoints and a component in a view written with `subnets`", () => {
    const arc = {
      transitionId: "serve",
      arcDirection: "input",
      placeId: "queue",
    } as const;
    const net = netOf({
      places: [{ id: "queue", name: "Queue" }],
      transitions: [
        {
          id: "serve",
          name: "Serve",
          inputArcs: [{ placeId: "queue", weight: 1 }],
          outputArcs: [],
        },
      ],
      subnets: [{ ...netOf({}), id: "billing", name: "Billing" }],
    });

    expect(basisQueryTarget(net, { kind: "arc", ...arc })).toEqual({
      kind: "found",
      target: { arc, id: generatedArcId(arc), name: "Serve input" },
      element: { kind: "arc", id: generatedArcId(arc) },
    });
    expect(
      basisQueryTarget(net, { kind: "component", name: "Billing" }),
    ).toMatchObject({
      kind: "found",
      element: { kind: "component", id: "billing" },
    });
  });
});

describe("latestNetDefinition", () => {
  const definition = netOf({ places: [{ id: "queue", name: "Queue" }] });
  const readBack = netOf({ places: [{ id: "served", name: "Served" }] });
  const read = (id: string, before: string | undefined, output: unknown) => ({
    id,
    toolName: "readNetStructure",
    output,
    metadata: { documentRevision: before === undefined ? {} : { before } },
  });
  const change = (id: string, after: string, withReadBack: boolean) => ({
    id,
    toolName: "addPlace",
    output: { applied: true },
    metadata: {
      documentRevision: { before: "earlier", after },
      ...(withReadBack ? { readBack } : {}),
    },
  });

  test("shows a single read at the revision it observed, with the caller's own call", () => {
    const only = read("read-1", "revision-1", { definition });
    const latest: LatestNetDefinition<typeof only> | undefined =
      latestNetDefinition([only]);

    expect(latest).toEqual({ definition, call: only, revision: "revision-1" });
    expect(latest?.call).toBe(only);
    const unrevised = read("read-1", undefined, { definition });
    const unrevisedLatest = latestNetDefinition([unrevised]);
    expect(unrevisedLatest).toEqual({
      definition,
      call: unrevised,
      revision: undefined,
    });
    expect(unrevisedLatest?.call).toBe(unrevised);
    expect(latestNetDefinition([])).toBeUndefined();
  });

  test("takes the latest result that shows the net, never an earlier one in its place", () => {
    const earlier = read("read-1", "revision-1", { definition });
    const withReadBack = change("change-1", "revision-2", true);
    const shown = latestNetDefinition([
      earlier,
      withReadBack,
      change("change-2", "revision-3", false),
      { id: "guide", toolName: "ledger_commit", output: {}, metadata: {} },
    ]);

    expect(shown).toEqual({
      definition: readBack,
      call: withReadBack,
      revision: "revision-2",
    });
    expect(shown?.call).toBe(withReadBack);
    expect(
      latestNetDefinition([earlier, read("read-2", "revision-2", {})]),
    ).toBeUndefined();
  });
});

test("basisTraceForModel gives each record its ID in place of its address", () => {
  const trace = {
    reflections: [{ address: "r1", text: "Why" }],
    obligations: [],
    claims: [{ address: "c1", text: "What" }],
    entities: [],
    superseded: { c0: "c1" },
    turns: [],
    missing: ["c9"],
  } as unknown as LedgerTrace;

  expect(basisTraceForModel(trace)).toEqual({
    reflections: [{ id: "r1", text: "Why" }],
    obligations: [],
    claims: [{ id: "c1", text: "What" }],
    entities: [],
    superseded: { c0: "c1" },
    turns: [],
  });
});
