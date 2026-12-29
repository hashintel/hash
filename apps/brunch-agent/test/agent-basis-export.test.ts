/**
 * `@hashintel/brunch-agent/agent/basis` is consumed by a host that is neither
 * Vite nor this app: plain Node loading the built package by its name, and a
 * NodeNext compiler with no DOM reading its emitted declarations. Both run
 * here against `consumer.ts`, through the built package that this task's
 * `^build` refreshes, never its source.
 */
import { expect, test } from "vitest";

import {
  basisQueryAmbiguousTypeElementReason,
  basisQueryReasons,
} from "@hashintel/brunch-agent";

import { consumerTypeFiles, runBuiltConsumer } from "./built-consumer.ts";

const consumer = new URL("agent-basis-export/consumer.ts", import.meta.url);

test("plain Node loads the built entry by name and gets each view, latest view and target", async () => {
  const { resolved, ...views } = (await runBuiltConsumer(consumer)) as {
    resolved: string;
  } & Record<string, unknown>;

  expect(resolved).toMatch(
    /\/libs\/@hashintel\/brunch-agent\/dist\/agent\/basis\.js$/,
  );
  expect(views).toEqual({
    typed: [false, false, false, false],
    mayShowNet: { read: true, change: true, hashGuide: false },
    read: { kind: "read", revision: "revision-1" },
    change: { kind: "change", revision: "revision-2", placeNames: ["Queue"] },
    changeWithoutReadBack: { kind: "nothing" },
    latest: { issuedEntry: 2, revision: "revision-2", sameCall: true },
    target: {
      ambiguous: {
        kind: "not-found",
        reason: basisQueryAmbiguousTypeElementReason,
      },
      missing: { kind: "not-found", reason: basisQueryReasons["not-found"] },
      scoped: {
        kind: "found",
        element: { kind: "typeElement", id: "size", typeId: "package" },
      },
    },
    traceTyped: [true, true],
    trace: {
      reflections: [],
      obligations: [],
      claims: [{ id: "c1", extra: { kept: true } }],
      entities: [],
      superseded: {},
      turns: [],
    },
  });
});

test("a NodeNext consumer without DOM types the entry from its built declarations", async () => {
  const files = await consumerTypeFiles(consumer);

  expect(files).toContainEqual(
    expect.stringMatching(
      /\/libs\/@hashintel\/brunch-agent\/dist\/agent\/basis\.d\.ts$/,
    ),
  );
  expect(
    files.filter((file) => file.includes("/libs/@hashintel/brunch-agent/src/")),
  ).toEqual([]);
});
