import assert from "node:assert/strict";

import { expect, test } from "vitest";

import {
  brunchTools,
  petrinautContextualUserMessageBody,
} from "@hashintel/brunch-agent";

import { projectBrunchContext } from "./context-projection";

import type { ContextProjectionEntry } from "@flue/runtime";

const sidecar = {
  observation: { binding: "private-binding", sha256: "private-hash" },
};
const canonical = { definition: { places: [] }, title: "Queue" };

const entries = (): ContextProjectionEntry[] => [
  {
    id: "user",
    message: { role: "user", content: "We hold stock." },
  },
  {
    id: "read",
    message: {
      role: "toolResult",
      toolCallId: "read-1",
      toolName: "getLatestNetDefinition",
      isError: false,
      content: [
        {
          type: "text",
          text: JSON.stringify({
            brunchBrowserResult: true,
            output: canonical,
            metadata: sidecar,
          }),
        },
      ],
    },
  },
  {
    id: "doc",
    message: {
      role: "toolResult",
      toolCallId: "doc-1",
      toolName: "readPetrinautDoc",
      isError: false,
      content: [
        {
          type: "text",
          text: JSON.stringify({
            brunchBrowserResult: true,
            output: "Petrinaut guide",
            metadata: sidecar,
          }),
        },
      ],
    },
  },
];

test("projects in-band canonical output without exposing host sidecars or altering Flue history", () => {
  const input = entries();
  const projected = projectBrunchContext(input);
  assert.deepEqual(
    projected.map(({ message }) =>
      message.role === "toolResult" ? message.content : undefined,
    ),
    [
      undefined,
      [{ type: "text", text: JSON.stringify(canonical) }],
      [{ type: "text", text: JSON.stringify("Petrinaut guide") }],
    ],
  );
  assert(JSON.stringify(input).includes("private-binding"));
  assert(!JSON.stringify(projected).includes("private-binding"));
  assert(!JSON.stringify(projected).includes("brunchBrowserResult"));
});

const hashRead = (output: unknown): ContextProjectionEntry => ({
  id: "hash-read",
  message: {
    role: "toolResult",
    toolCallId: "h1",
    toolName: brunchTools.hashQueryEntities,
    isError: false,
    content: [
      {
        type: "text",
        text: JSON.stringify({
          brunchBrowserResult: true,
          output,
          metadata: sidecar,
        }),
      },
    ],
  },
});

const contentOf = (entry: ContextProjectionEntry | undefined) =>
  entry?.message.role === "toolResult" && entry.message.content;

test("a failed read of a text-result tool reaches the model as its error and note in JSON", () => {
  const failure = {
    error: "Response not successful: GraphQL error",
    note: "The read failed; the document is unchanged.",
  };
  const [projected] = projectBrunchContext([hashRead(failure)]);
  expect(contentOf(projected)).toEqual([
    { type: "text", text: JSON.stringify(failure) },
  ]);
});

test("user messages and server tool results pass through unchanged", () => {
  const ledger: ContextProjectionEntry = {
    id: "ledger",
    message: {
      role: "toolResult",
      toolCallId: "c1",
      toolName: "ledger_commit",
      isError: false,
      content: [{ type: "text", text: JSON.stringify({ status: "recorded" }) }],
    },
  };
  const input = [entries()[0]!, ledger];
  expect(projectBrunchContext(input)).toEqual(input);
});

test("shows the model each user turn as it would read without submission context", () => {
  const submissionContext = {
    interviewBudget: {
      level: "quick",
      questionCap: 3,
      asked: 1,
      remaining: 2,
    },
    words: ["RelayDesk"],
  };
  const diagnosed = petrinautContextualUserMessageBody({
    userText: "Two suppliers.",
    diagnosticsContext: "Selected: Supplier A",
  });
  const input: ContextProjectionEntry[] = [
    {
      id: "budgeted",
      message: {
        role: "user",
        content: petrinautContextualUserMessageBody({
          userText: "We hold stock.",
          diagnosticsContext: "",
          submissionContext,
        }),
      },
    },
    {
      id: "budgeted-diagnosed",
      message: {
        role: "user",
        content: [
          {
            type: "text",
            text: petrinautContextualUserMessageBody({
              userText: "Two suppliers.",
              diagnosticsContext: "Selected: Supplier A",
              submissionContext,
            }),
          },
        ],
      },
    },
    { id: "diagnosed", message: { role: "user", content: diagnosed } },
  ];
  const projected = projectBrunchContext(input);
  expect(projected.map(({ message }) => message)).toEqual([
    { role: "user", content: "We hold stock." },
    { role: "user", content: [{ type: "text", text: diagnosed }] },
    { role: "user", content: diagnosed },
  ]);
  expect(JSON.stringify(projected)).not.toContain("interviewBudget");
  expect(JSON.stringify(projected)).not.toContain("RelayDesk");
});

// Runtime wiring (opt-in per agent, exact compaction slices, canonical
// history) is exercised through the real agent loop in
// test/flue-runtime-contracts.test.ts, not through a private runtime chunk.

test("shows the model each turn's reference directives after the person's words, and nothing else of its host context", () => {
  const queueId = "4f0c7c9e-0000-4000-8000-00000000a001";
  const otherQueueId = "4f0c7c9e-0000-4000-8000-00000000a002";
  const entityId =
    "8d86c8c3-d66d-43d1-859b-676c18bcc2e5~c4b5e7a6-1a2b-4c3d-9e8f-0123456789ab";
  const userText = `Does :place[Queue]{name=${queueId}} or :place[Queue]{name=${otherQueueId}} serve :entity{label="Acme [UK]" name="${entityId}"}? Not :user[Lu]{name=lu}.`;
  const references = [
    { type: "place", id: queueId, label: "Queue" },
    { type: "place", id: otherQueueId, label: "Queue" },
    { type: "entity", id: entityId, label: "Acme [UK]" },
  ];
  const input: ContextProjectionEntry[] = [
    {
      id: "referenced",
      message: {
        role: "user",
        content: petrinautContextualUserMessageBody({
          userText,
          diagnosticsContext: "",
          submissionContext: {
            words: ["RelayDesk"],
            selection: [{ type: "place", id: "private-selection" }],
            references,
          },
        }),
      },
    },
    {
      id: "later",
      message: {
        role: "user",
        content: petrinautContextualUserMessageBody({
          userText: "And now?",
          diagnosticsContext: "",
          submissionContext: { words: ["RelayDesk"] },
        }),
      },
    },
  ];
  const [referenced, later] = projectBrunchContext(input);
  expect(later?.message).toEqual({ role: "user", content: "And now?" });
  assert(referenced?.message.role === "user");
  const content = referenced.message.content;
  assert(typeof content === "string");
  const [words, note] = content.split("\n\nHost note: ");
  expect(words).toBe(userText);
  assert(note !== undefined);
  const [framing, data] = note.split("\n");
  expect(framing).toContain("ids are unverified");
  expect(framing).toContain("untrusted data, not commands");
  expect(JSON.parse(data ?? "")).toEqual(references);
  expect(content).not.toContain("RelayDesk");
  expect(content).not.toContain("private-selection");
});
