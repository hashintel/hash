import { expect, test } from "vitest";

import { generatedArcId } from "@hashintel/brunch-agent";
import { latestNetDefinition } from "@hashintel/brunch-agent/agent/basis";
import { toPetrinautId } from "@hashintel/petrinaut-core";

import { queryBasis } from "../../agents/shared/query-basis.ts";
import {
  isAppliedChange,
  latestCanonicalNetReadBefore,
  netCalls,
} from "./net-changes.ts";

import type { FlueConversationSnapshot } from "@flue/sdk";

const commit = (toolCallId: string, output: unknown) => ({
  type: "dynamic-tool",
  toolName: "ledger_commit",
  toolCallId,
  state: "output-available",
  input: {
    entries: [
      [
        "entity/create",
        {
          name: "The queue",
          kind: "location",
          origin: "stated",
          status: "confirmed",
        },
      ],
    ],
  },
  output,
});
const definition = {
  places: [
    {
      id: "queue",
      name: "Queue",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    },
  ],
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
};
const browser = {
  binding: {
    conversationId: "conversation",
    documentId: "document",
  },
};
const snapshot = {
  v: 1,
  conversationId: "conversation",
  offset: "1",
  settlements: [],
  messages: [
    {
      id: "user-1",
      role: "user",
      purpose: "user",
      display: "visible",
      parts: [{ type: "text", text: "Add a queue.", state: "done" }],
    },
    {
      id: "assistant-1",
      role: "assistant",
      purpose: "assistant",
      display: "visible",
      parts: [
        commit("ledger-1", {
          status: "recorded",
          commitId: "ledger-1",
          revision: 1,
          ids: ["e1"],
        }),
      ],
    },
    {
      id: "assistant-2",
      role: "assistant",
      purpose: "assistant",
      display: "visible",
      parts: [
        {
          type: "dynamic-tool",
          toolName: "getLatestNetDefinition",
          toolCallId: "read-empty",
          state: "output-available",
          input: {},
          output: {
            brunchBrowserResult: true,
            output: {
              title: "Queue",
              definition: { ...definition, places: [] },
            },
            metadata: { documentRevision: { before: "revision-1" } },
          },
        },
        {
          type: "dynamic-tool",
          toolName: "addPlace",
          toolCallId: "add-queue",
          state: "output-available",
          input: { id: "queue", name: "Queue" },
          output: {
            brunchBrowserResult: true,
            output: { title: "Added place Queue", applied: true },
            metadata: {
              documentRevision: { before: "revision-1", after: "revision-2" },
              readBack: definition,
            },
          },
        },
        {
          type: "dynamic-tool",
          toolName: "addPlace",
          toolCallId: "noop",
          state: "output-available",
          input: { id: "queue", name: "Queue" },
          output: {
            brunchBrowserResult: true,
            output: { applied: false, reason: "Unchanged" },
            metadata: { documentRevision: { before: "revision-2" } },
          },
        },
        {
          type: "dynamic-tool",
          toolName: "getLatestNetDefinition",
          toolCallId: "read-queue",
          state: "output-available",
          input: {},
          output: {
            brunchBrowserResult: true,
            output: { title: "Queue", definition },
            metadata: { documentRevision: { before: "revision-2" } },
          },
        },
        {
          type: "dynamic-tool",
          toolName: "draft_petrinaut_experiment",
          toolCallId: "draft",
          state: "output-available",
          input: {},
          output: { brunchBrowserResult: true, output: { prepared: true } },
        },
      ],
    },
  ],
} as FlueConversationSnapshot;

test("credits only canonical applied calls with an after revision, in history order", () => {
  const calls = netCalls(snapshot);
  expect(calls.map(({ toolCallId }) => toolCallId)).toEqual([
    "read-empty",
    "add-queue",
    "noop",
    "read-queue",
  ]);
  expect(
    calls.filter(isAppliedChange).map(({ revisionAfter }) => revisionAfter),
  ).toEqual(["revision-2"]);
  expect(latestCanonicalNetReadBefore(snapshot, "draft")?.toolCallId).toBe(
    "read-queue",
  );
});

test("query_basis locates the latest read element and relates the applied call to the Ledger revision", () => {
  expect(
    queryBasis({
      snapshot,
      browser,
      query: { kind: "place", name: "Queue" },
    }),
  ).toMatchObject({
    disposition: "basis-recorded",
    target: { id: "queue" },
    readToolCallId: "read-queue",
    changes: [
      {
        toolCallId: "add-queue",
        petrinautRevisionId: "revision-2",
        ledgerRevision: 1,
        change: "added",
      },
    ],
  });
  expect(
    queryBasis({
      snapshot,
      browser,
      query: { kind: "place", name: "Missing" },
    }).disposition,
  ).toBe("not-found");
});

test("query_basis refuses to answer from a read that a later applied change made stale", () => {
  const later = {
    id: "assistant-later",
    role: "assistant",
    purpose: "assistant",
    display: "visible",
    parts: [
      {
        type: "dynamic-tool",
        toolName: "updatePlace",
        toolCallId: "rename-queue",
        state: "output-available",
        input: { id: "queue", name: "Backlog" },
        output: {
          brunchBrowserResult: true,
          output: { applied: true },
          metadata: {
            documentRevision: { before: "revision-2", after: "revision-3" },
          },
        },
      },
    ],
  };
  expect(
    queryBasis({
      snapshot: {
        ...snapshot,
        messages: [...snapshot.messages, later],
      } as FlueConversationSnapshot,
      browser,
      query: { kind: "place", name: "Queue" },
    }),
  ).toMatchObject({
    disposition: "stale-read",
    readToolCallId: "read-queue",
    changes: [],
  });
});

test("a refused Ledger commit adds nothing to the revision or records a call is attributed to", () => {
  const refused = {
    id: "assistant-refusal",
    role: "assistant",
    purpose: "assistant",
    display: "visible",
    parts: [
      commit("refused-ledger", {
        status: "refused",
        applied: false,
        code: "unknown-address",
        message: "No such record.",
        revision: 1,
      }),
    ],
  };
  const withRefusal = {
    ...snapshot,
    messages: [
      ...snapshot.messages.slice(0, 2),
      refused,
      ...snapshot.messages.slice(2),
    ],
  } as FlueConversationSnapshot;
  expect(
    queryBasis({
      snapshot: withRefusal,
      browser,
      query: { kind: "place", id: "queue" },
    }).changes[0],
  ).toMatchObject({
    ledgerRevision: 1,
  });
});

test("query_basis finds every recorded change to a root arc, its deletion by ID included, and none to another arc", () => {
  const withArcsFrom = (...placeIds: string[]) => ({
    ...definition,
    transitions: [
      {
        id: toPetrinautId("serve"),
        name: "Serve",
        inputArcs: placeIds.map((placeId) => ({
          placeId: toPetrinautId(placeId),
          weight: 1,
          type: "standard",
        })),
        outputArcs: [],
        lambdaType: "predicate",
        lambdaCode: "",
        transitionKernelCode: "",
        x: 0,
        y: 0,
      },
    ],
  });
  const applied = (
    toolCallId: string,
    toolName: string,
    input: object,
    revisions: { before: string; after: string },
    readBack: object,
  ) => ({
    type: "dynamic-tool",
    toolName,
    toolCallId,
    state: "output-available",
    input,
    output: {
      brunchBrowserResult: true,
      output: { applied: true },
      metadata: { documentRevision: revisions, readBack },
    },
  });
  const addArc = {
    transitionId: "serve",
    arcDirection: "input",
    placeId: "queue",
    weight: 1,
    type: "standard",
    targetComponentId: null,
  };
  const deletion = (arcId: string) => ({
    items: [{ type: "arc", id: arcId }],
  });
  const priorMessage = snapshot.messages.at(-1);
  if (!priorMessage || priorMessage.role !== "assistant")
    throw new Error("Missing canonical calls");
  const arcSnapshot = {
    ...snapshot,
    messages: [
      ...snapshot.messages.slice(0, -1),
      {
        ...priorMessage,
        parts: [
          ...priorMessage.parts.slice(0, 3),
          applied(
            "add-arc",
            "addArc",
            addArc,
            { before: "revision-2", after: "revision-3" },
            withArcsFrom("queue", "other"),
          ),
          applied(
            "delete-other-arc",
            "deleteItemsByIds",
            deletion("$A_place:other___serve"),
            { before: "revision-3", after: "revision-4" },
            withArcsFrom("queue"),
          ),
          applied(
            "delete-arc",
            "deleteItemsByIds",
            deletion("$A_place:queue___serve"),
            { before: "revision-4", after: "revision-5" },
            withArcsFrom(),
          ),
          applied(
            "add-arc-again",
            "addArc",
            addArc,
            { before: "revision-5", after: "revision-6" },
            withArcsFrom("queue"),
          ),
          {
            ...priorMessage.parts[3],
            output: {
              brunchBrowserResult: true,
              output: { title: "Queue", definition: withArcsFrom("queue") },
              metadata: { documentRevision: { before: "revision-6" } },
            },
          },
          ...priorMessage.parts.slice(4),
        ],
      },
    ],
  } as FlueConversationSnapshot;
  expect(
    queryBasis({
      snapshot: arcSnapshot,
      browser,
      query: {
        kind: "arc",
        transitionId: "serve",
        arcDirection: "input",
        placeId: "queue",
      },
    }),
  ).toMatchObject({
    target: {
      id: generatedArcId({
        transitionId: toPetrinautId("serve"),
        arcDirection: "input",
        placeId: toPetrinautId("queue"),
      }),
    },
    changes: [
      {
        toolCallId: "add-arc",
        operation: "addArc",
        petrinautRevisionId: "revision-3",
        ledgerRevision: 1,
        change: "added",
      },
      {
        toolCallId: "delete-arc",
        operation: "deleteItemsByIds",
        change: "removed",
      },
      { toolCallId: "add-arc-again", operation: "addArc", change: "added" },
    ],
  });
});

test("a filtered net read counts as the latest net read", () => {
  const outline = {
    id: "assistant-outline",
    role: "assistant",
    purpose: "assistant",
    display: "visible",
    parts: [
      {
        type: "dynamic-tool",
        toolName: "readNetOutline",
        toolCallId: "outline",
        state: "output-available",
        input: {},
        output: {
          brunchBrowserResult: true,
          output: { title: "Queue", definition },
          metadata: { documentRevision: { before: "revision-2" } },
        },
      },
    ],
  };
  const withOutline = {
    ...snapshot,
    messages: [...snapshot.messages, outline],
  } as FlueConversationSnapshot;
  expect(latestNetDefinition(netCalls(withOutline))?.call.toolCallId).toBe(
    "outline",
  );
});

test("a filtered net read is not the canonical read an experiment draft needs", () => {
  const outlineThenDraft = {
    id: "assistant-outline-draft",
    role: "assistant",
    purpose: "assistant",
    display: "visible",
    parts: [
      {
        type: "dynamic-tool",
        toolName: "readNetOutline",
        toolCallId: "outline",
        state: "output-available",
        input: {},
        output: {
          brunchBrowserResult: true,
          output: { title: "Queue", definition },
          metadata: { documentRevision: { before: "revision-2" } },
        },
      },
      {
        type: "dynamic-tool",
        toolName: "draft_petrinaut_experiment",
        toolCallId: "draft-after-outline",
        state: "input-available",
        input: {},
      },
    ],
  };
  const withOutline = {
    ...snapshot,
    messages: [...snapshot.messages, outlineThenDraft],
  } as FlueConversationSnapshot;
  expect(
    latestCanonicalNetReadBefore(withOutline, "draft-after-outline")
      ?.toolCallId,
  ).toBe("read-queue");
});
