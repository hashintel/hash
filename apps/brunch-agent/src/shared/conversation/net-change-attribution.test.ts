import { expect, test } from "vitest";

import { callsForElement } from "./net-changes.ts";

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
          transitionId: "Serve",
          placeId: "Queue",
          arcDirection: "input",
          type: "inhibitor",
        }),
        applied("element", "addTypeElement", {
          typeId: "Customer",
          element: { id: "age", type: "real" },
        }),
        applied("place", "petrinaut_create_place", {
          editor_id: "process-editor",
          id: "Queue",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        }),
        applied("place-moved", "petrinaut_update_place", {
          editor_id: "process-editor",
          placeId: "Queue",
          position: { x: 100, y: 200 },
        }),
        applied("arc-moved", "petrinaut_update_arc", {
          editor_id: "process-editor",
          transitionId: "Serve",
          arcDirection: "input",
          placeId: "Queue",
          newPlaceId: "Buffer",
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
  expect(attributed("type", "Customer")).toEqual(["element"]);
});

test("a HASH Petrinaut tool's change is attributed by the element kinds its canonical operation targets", () => {
  expect(attributed("place", "Queue")).toEqual(["place"]);
});

const arcAttributed = (placeId: string) =>
  callsForElement(snapshot, {
    kind: "arc",
    id: "arc",
    arc: {
      transitionId: "Serve",
      arcDirection: "input",
      placeId,
    },
  }).map(({ toolCallId }) => toolCallId);

test("a merged arc update is attributed, through the canonical calls it makes, to the arc it retargeted and reweighted", () => {
  expect(arcAttributed("Buffer")).toEqual(["arc-moved"]);
  // The arc it moved away from keeps only its own changes.
  expect(arcAttributed("Queue")).toEqual(["arc-kind"]);
});

test("a change is attributed to the element whose ID it wrote exactly, case included", () => {
  expect(attributed("type", "Customer")).toEqual(["element"]);
  expect(attributed("type", "customer")).toEqual([]);
  expect(attributed("place", "queue")).toEqual([]);
});
