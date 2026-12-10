import { describe, expect, test } from "vitest";

import { toPetrinautId } from "@hashintel/petrinaut-core";

import { callsForElement, netCalls } from "./net-changes.ts";

import type { FlueConversationSnapshot } from "@flue/sdk";

const applied = (toolCallId: string, toolName: string, input: unknown) => ({
  type: "dynamic-tool",
  toolCallId,
  toolName,
  state: "output-available",
  input,
  output: {
    brunchBrowserResult: true,
    output: { applied: true },
    metadata: {
      documentRevision: { before: `${toolCallId}-0`, after: `${toolCallId}-1` },
    },
  },
});

const snapshot = {
  v: 1,
  conversationId: "conversation",
  offset: "1",
  settlements: [],
  messages: [
    {
      id: "assistant-1",
      role: "assistant",
      purpose: "assistant",
      display: "visible",
      parts: [
        applied("arc-kind", "updateArcType", {
          transitionId: "serve",
          placeId: "queue",
          arcDirection: "input",
          type: "inhibitor",
        }),
        applied("element", "addTypeElement", {
          typeId: "customer",
          element: { elementId: "age", name: "age", type: "real" },
        }),
        applied("place", "petrinaut_create_place", {
          editor_id: "process-editor",
          id: "queue",
          name: "Queue",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        }),
        applied("place-moved", "petrinaut_update_place", {
          editor_id: "process-editor",
          placeId: "queue",
          position: { x: 100, y: 200 },
        }),
        applied("arc-moved", "petrinaut_update_arc", {
          editor_id: "process-editor",
          transitionId: "serve",
          arcDirection: "input",
          placeId: "queue",
          newPlaceId: "buffer",
          weight: 2,
        }),
      ],
    },
  ],
} as unknown as FlueConversationSnapshot;

const attributed = (
  kind: Parameters<typeof callsForElement>[1]["kind"],
  id: string,
) =>
  callsForElement(snapshot, { kind, id }).map(({ toolCallId }) => toolCallId);

test("a change is attributed by the element kinds its canonical tool targets, not by its name", () => {
  // An arc's type is its arc kind, never a token type that shares the ID.
  expect(attributed("type", "inhibitor")).toEqual([]);
  // A type element belongs to its type.
  expect(attributed("type", "customer")).toEqual(["element"]);
});

test("a HASH Petrinaut tool's change is attributed by the element kinds its canonical operation targets", () => {
  expect(attributed("place", toPetrinautId("queue"))).toEqual(["place"]);
});

const arcAttributed = (placeId: string) =>
  callsForElement(snapshot, {
    kind: "arc",
    id: "arc",
    arc: {
      transitionId: toPetrinautId("serve"),
      arcDirection: "input",
      placeId: toPetrinautId(placeId),
    },
  }).map(({ toolCallId }) => toolCallId);

test("a merged arc update is attributed, through the canonical calls it makes, to the arc it retargeted and reweighted", () => {
  expect(arcAttributed("buffer")).toEqual(["arc-moved"]);
  // The arc it moved away from keeps only its own changes.
  expect(arcAttributed("queue")).toEqual(["arc-kind"]);
});

test("a change written with the model's own ids is attributed to the converted element the document holds", () => {
  expect(attributed("type", toPetrinautId("customer"))).toEqual(["element"]);
  // Only values under id keys convert, so the element type `real` names no type.
  expect(attributed("type", toPetrinautId("real"))).toEqual([]);
});

const queue = "804f5a1e-0000-4000-8000-000000000001";
const serve = "622c0d3a-0000-4000-8000-000000000002";

/** A settled change, recorded as the model wrote it, with what its short IDs resolved to beside its result. */
const appliedWith = (
  toolCallId: string,
  toolName: string,
  input: unknown,
  resolvedElementIds?: Record<string, string>,
) => ({
  ...applied(toolCallId, toolName, input),
  output: {
    ...applied(toolCallId, toolName, input).output,
    ...(resolvedElementIds === undefined ? {} : { resolvedElementIds }),
  },
});

const shortIdSnapshot = {
  ...snapshot,
  messages: [
    {
      id: "assistant-short",
      role: "assistant",
      purpose: "assistant",
      display: "visible",
      parts: [
        appliedWith(
          "update-short",
          "updatePlace",
          { placeId: "804f", update: { name: "Waiting" } },
          { "804f": queue },
        ),
        appliedWith(
          "weight-short",
          "updateArcWeight",
          {
            transitionId: "622c",
            arcDirection: "input",
            placeId: "804f",
            weight: 2,
          },
          { "622c": serve, "804f": queue },
        ),
        appliedWith(
          "remove-short",
          "removeTransition",
          { transitionId: "622c" },
          { "622c": serve },
        ),
        appliedWith("update-full", "updatePlace", {
          placeId: queue,
          update: { name: "Queue" },
        }),
        appliedWith("update-invented", "updatePlace", {
          placeId: "buffer",
          update: { name: "Buffer" },
        }),
        // Recorded before maps existed: a short ID then was an invented ID.
        appliedWith("update-unmapped", "updatePlace", {
          placeId: "804f",
          update: { name: "Unmapped" },
        }),
      ],
    },
  ],
} as unknown as FlueConversationSnapshot;

const shortIdAttributed = (element: Parameters<typeof callsForElement>[1]) =>
  callsForElement(shortIdSnapshot, element).map(({ toolCallId }) => toolCallId);

describe("a change written with short IDs", () => {
  test("is credited to the element its recorded map resolved them to", () => {
    expect(shortIdAttributed({ kind: "place", id: queue })).toEqual([
      "update-short",
      "update-full",
    ]);
    expect(shortIdAttributed({ kind: "transition", id: serve })).toEqual([
      "remove-short",
    ]);
  });

  test("on an arc is credited to the arc its transition and place resolve to", () => {
    expect(
      shortIdAttributed({
        kind: "arc",
        id: "arc",
        arc: { transitionId: serve, arcDirection: "input", placeId: queue },
      }),
    ).toEqual(["weight-short"]);
  });

  test("leaves invented IDs and calls recorded without a map read as before", () => {
    expect(
      shortIdAttributed({ kind: "place", id: toPetrinautId("buffer") }),
    ).toEqual(["update-invented"]);
    expect(
      shortIdAttributed({ kind: "place", id: toPetrinautId("804f") }),
    ).toEqual(["update-unmapped"]);
  });
});

const done = "804f9b2c-0000-4000-8000-000000000003";
const editor = { editor_id: "process-editor" };

/** HASH's own tools, written with short IDs, each with its recorded map. */
const hashShortIdSnapshot = {
  ...snapshot,
  messages: [
    {
      id: "assistant-hash",
      role: "assistant",
      purpose: "assistant",
      display: "visible",
      parts: [
        appliedWith(
          "hash-rename",
          "petrinaut_update_place",
          { ...editor, placeId: "804f", update: { name: "Waiting" } },
          { "804f": queue },
        ),
        // A merged update: a retarget, then a reweight at the new endpoint.
        appliedWith(
          "hash-retarget",
          "petrinaut_update_arc",
          {
            ...editor,
            transitionId: "622c",
            arcDirection: "input",
            placeId: "804f",
            newPlaceId: "804f9",
            weight: 2,
          },
          { "622c": serve, "804f": queue, "804f9": done },
        ),
        appliedWith(
          "hash-remove",
          "petrinaut_remove_transition",
          { ...editor, transitionId: "622c" },
          { "622c": serve },
        ),
      ],
    },
  ],
} as unknown as FlueConversationSnapshot;

const hashAttributed = (element: Parameters<typeof callsForElement>[1]) =>
  callsForElement(hashShortIdSnapshot, element).map(
    ({ toolCallId }) => toolCallId,
  );

describe("a HASH change written with short IDs", () => {
  test("reads, in netCalls, as the call with the stored IDs its map resolved", () => {
    expect(
      netCalls(hashShortIdSnapshot).map(({ toolCallId, input }) => ({
        toolCallId,
        input,
      })),
    ).toEqual([
      {
        toolCallId: "hash-rename",
        input: { ...editor, placeId: queue, update: { name: "Waiting" } },
      },
      {
        toolCallId: "hash-retarget",
        input: {
          ...editor,
          transitionId: serve,
          arcDirection: "input",
          placeId: queue,
          newPlaceId: done,
          weight: 2,
        },
      },
      {
        toolCallId: "hash-remove",
        input: { ...editor, transitionId: serve },
      },
    ]);
  });

  test("is credited to the elements its map resolved them to, through each of a merged update's calls", () => {
    expect(hashAttributed({ kind: "place", id: queue })).toEqual([
      "hash-rename",
    ]);
    expect(hashAttributed({ kind: "transition", id: serve })).toEqual([
      "hash-remove",
    ]);
    expect(
      hashAttributed({
        kind: "arc",
        id: "arc",
        arc: { transitionId: serve, arcDirection: "input", placeId: done },
      }),
    ).toEqual(["hash-retarget"]);
  });
});
