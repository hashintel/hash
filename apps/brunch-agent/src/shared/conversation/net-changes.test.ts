import { expect, test } from "vitest";

import { generatedArcId } from "@hashintel/brunch-agent";

import { queryBasis } from "../../agents/shared/query-basis.ts";
import {
  isAppliedChange,
  latestNetDefinition,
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
      id: "Queue",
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
          toolName: "addPlace",
          toolCallId: "add-queue",
          state: "output-available",
          input: { id: "Queue" },
          output: {
            brunchBrowserResult: true,
            output: { title: "Added place Queue", applied: true },
            metadata: {
              documentRevision: { before: "revision-1", after: "revision-2" },
            },
          },
        },
        {
          type: "dynamic-tool",
          toolName: "addPlace",
          toolCallId: "noop",
          state: "output-available",
          input: { id: "Queue" },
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
      query: { kind: "place", id: "Queue" },
    }),
  ).toMatchObject({
    disposition: "basis-absent",
    target: { id: "Queue" },
    readToolCallId: "read-queue",
    changes: [
      {
        toolCallId: "add-queue",
        petrinautRevisionId: "revision-2",
        ledgerRevision: 1,
      },
    ],
  });
  expect(
    queryBasis({
      snapshot,
      browser,
      query: { kind: "place", id: "Missing" },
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
        toolName: "renameEntity",
        toolCallId: "rename-queue",
        state: "output-available",
        input: { kind: "place", id: "Queue", to: "Backlog" },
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
      query: { kind: "place", id: "Queue" },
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
      query: { kind: "place", id: "Queue" },
    }).changes[0],
  ).toMatchObject({
    ledgerRevision: 1,
  });
});

test("query_basis matches a root arc to canonical addArc by transition, direction and place, and to a batch deletion by its generated ID", () => {
  const arcDefinition = {
    ...definition,
    transitions: [
      {
        id: "Serve",
        inputArcs: [{ placeId: "Queue", weight: 1, type: "standard" }],
        outputArcs: [],
        lambdaType: "predicate",
        lambdaCode: "",
        transitionKernelCode: "",
        x: 0,
        y: 0,
      },
    ],
  };
  const arcCall = {
    type: "dynamic-tool",
    toolName: "addArc",
    toolCallId: "add-arc",
    state: "output-available",
    input: {
      transitionId: "Serve",
      arcDirection: "input",
      placeId: "Queue",
      weight: 1,
      type: "standard",
      targetComponentId: null,
    },
    output: {
      brunchBrowserResult: true,
      output: { applied: true },
      metadata: {
        documentRevision: { before: "revision-2", after: "revision-3" },
      },
    },
  };
  const deletion = (toolCallId: string, arcId: string, after: string) => ({
    type: "dynamic-tool",
    toolName: "deleteItemsByIds",
    toolCallId,
    state: "output-available",
    input: { items: [{ type: "arc", id: arcId }] },
    output: {
      brunchBrowserResult: true,
      output: { applied: true },
      metadata: { documentRevision: { before: "revision-2", after } },
    },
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
          ...priorMessage.parts.slice(0, 2),
          deletion("delete-other-arc", "$A_place:Other___Serve", "revision-2a"),
          deletion("delete-arc", "$A_place:Queue___Serve", "revision-2b"),
          arcCall,
          {
            ...priorMessage.parts[2],
            output: {
              brunchBrowserResult: true,
              output: { title: "Queue", definition: arcDefinition },
              metadata: { documentRevision: { before: "revision-3" } },
            },
          },
          ...priorMessage.parts.slice(3),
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
        transitionId: "Serve",
        arcDirection: "input",
        placeId: "Queue",
      },
    }),
  ).toMatchObject({
    target: {
      id: generatedArcId({
        transitionId: "Serve",
        arcDirection: "input",
        placeId: "Queue",
      }),
    },
    changes: [
      { toolCallId: "delete-arc", operation: "deleteItemsByIds" },
      {
        toolCallId: "add-arc",
        operation: "addArc",
        petrinautRevisionId: "revision-3",
        ledgerRevision: 1,
      },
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
  expect(latestNetDefinition(withOutline)?.call.toolCallId).toBe("outline");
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
