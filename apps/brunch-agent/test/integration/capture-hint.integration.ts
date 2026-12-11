/**
 * The capture hint through the real built Flue mount with a local scripted
 * model; no provider calls. Spawned by `capture-hint.test.ts`, once with
 * `BRUNCH_CAPTURE_HINT` set to `parse` and once with it off, since the built
 * application reads the switch when it loads. Each run prints a digest of
 * its model requests with any hint taken out, so the wrapper can show that
 * the hint is the only difference between the two.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  type AssistantMessage,
  fauxAssistantMessage,
  type FauxResponseStep,
  fauxProvider,
  fauxText,
  fauxToolCall,
  getCurrentSystemPrompt,
  type JsonObject,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import { createFlueClient } from "@flue/sdk";

import {
  agentOwnershipHeaders,
  brunchSignals,
  brunchTools,
  foldCommits,
  ledgerCommentsMessage,
  petrinautContextualUserMessageBody,
  petrinautSubmissionContext,
  petrinautUserMessageText,
} from "@hashintel/brunch-agent";
import { createFlueAiSdkAdapter } from "@local/flue-aisdk-transport";
import { installFauxProvider } from "@local/pi-faux-providers/install-faux-provider";

import { captureHintSignalType } from "../../src/agents/petrinaut/capture/capture-hint.ts";
import { flueConversationId } from "../../src/shared/conversation/identity.ts";
import { loadBuiltBrunchApplication } from "../load-built-application.ts";

const hintOn = process.env.BRUNCH_CAPTURE_HINT === "parse";

const directory = mkdtempSync(join(tmpdir(), "brunch-capture-hint-"));
process.env.NODE_ENV = "test";
process.env.OTEL_SDK_DISABLED = "true";
process.env.BRUNCH_DEV_DB_PATH = join(directory, "conversation.db");
process.env.BRUNCH_DB_KIND = "sqlite";
process.env.BRUNCH_CHAT_MODEL = "openai/gpt-5.5-2026-04-23";
process.env.BRUNCH_STEP_A_ACCOUNTING = "";
delete process.env.HASH_OTLP_ENDPOINT;

const faux = fauxProvider({ provider: "openai" });
installFauxProvider(faux.provider);
const application = await loadBuiltBrunchApplication();

const identity = {
  actorKey: "capture-hint-owner",
  conversationId: `capture-hint-${crypto.randomUUID()}`,
};
const client = createFlueClient({
  url: `http://brunch.local/agents/petrinaut/${flueConversationId(identity)}`,
  headers: agentOwnershipHeaders(identity),
  fetch: async (input, init) =>
    application.fetch(
      input instanceof Request ? input : new Request(input, init),
    ),
});

const allowanceInstruction = "Interview length:";
const selectedId = "6f3e1a52-8d6b-4c1e-9a77-0b2f4e9c1d08";
const hintTag = `<${captureHintSignalType}`;
const instructionsUpdated = "System instructions updated";

const personText =
  "We quarantine Flowbind on arrival, for about 4 days. QA says it rarely fails.";
const laterText = "Flowbind then goes to the cold room.";
const messageBody = (userText: string) =>
  petrinautContextualUserMessageBody({
    userText,
    diagnosticsContext: "",
    submissionContext: petrinautSubmissionContext({
      interviewBudget: {
        level: "standard",
        questionCap: 6,
        asked: 2,
        remaining: 4,
      },
      selection: [{ type: "place", id: selectedId }],
    }),
  });

const textOf = (message: TranscriptContext["messages"][number]): string =>
  message.role === "user" || message.role === "toolResult"
    ? typeof message.content === "string"
      ? message.content
      : message.content
          .flatMap((part) => (part.type === "text" ? [part.text] : []))
          .join("")
    : "";

/** What one model request was sent. */
interface ModelRequest {
  readonly system: string;
  readonly messages: TranscriptContext["messages"];
}

const requests: ModelRequest[] = [];
const respond = (responses: readonly AssistantMessage[]) =>
  faux.setResponses([
    ...responses.map((response): FauxResponseStep => (context) => {
      requests.push({
        system: getCurrentSystemPrompt(context.messages),
        messages: structuredClone(context.messages),
      });
      return response;
    }),
    fauxAssistantMessage([fauxText("An unscripted extra step.")]),
  ]);

/**
 * A request as the model reads it, without any hint, and without the fields
 * that differ between runs: times, response ids, usage, and the scripted
 * model's per-process API name.
 */
const withoutHint = ({ system, messages }: ModelRequest) =>
  JSON.stringify({
    system,
    messages: messages
      .filter((message) => !textOf(message).includes(hintTag))
      .map((message) =>
        Object.fromEntries(
          Object.entries(message).filter(
            ([key]) =>
              !["api", "timestamp", "responseId", "usage"].includes(key),
          ),
        ),
      ),
  });

const commit = fauxToolCall(
  brunchTools.ledgerCommit,
  {
    entries: [
      [
        "entity/create",
        {
          name: "Flowbind",
          kind: "resource",
          origin: "stated",
          status: "confirmed",
        },
      ],
    ],
    endTurn: true,
  } as unknown as JsonObject,
  { id: "commit-flowbind" },
);

/** What the chat shows, by the rules Brunch's own adapter uses. */
const chat = createFlueAiSdkAdapter({
  clientToolNames: new Set(),
  userSignalTags: new Set([brunchSignals.ledgerComments]),
});

try {
  // Turn 1: the person's message, a tool step, then a reply that commits.
  respond([
    fauxAssistantMessage([fauxToolCall(brunchTools.ping, {}, { id: "ping" })], {
      stopReason: "toolUse",
    }),
    fauxAssistantMessage([fauxText("Noted. How long is release?"), commit], {
      stopReason: "toolUse",
    }),
  ]);
  await client.wait(
    await client.send({
      message: { kind: "user", body: messageBody(personText) },
    }),
  );
  const firstTurn = await client.history();
  const [first, second] = requests;
  assert.ok(first && second, "The person's turn makes two model requests.");
  assert.equal(requests.length, 2);

  // Both requests carry the allowance and the selection, and the system text
  // does not change between them, so the prompt cache holds.
  for (const request of [first, second]) {
    assert.ok(request.system.includes(allowanceInstruction), request.system);
    assert.ok(request.system.includes(selectedId), request.system);
  }
  assert.equal(second.system, first.system);
  assert.ok(
    !JSON.stringify(firstTurn).includes(instructionsUpdated) &&
      !requests.some(({ messages }) =>
        messages.some((message) =>
          textOf(message).includes(instructionsUpdated),
        ),
      ),
    "No instructions-updated signal is recorded in the turn.",
  );

  const personIndex = firstTurn.messages.findIndex(
    (message) => message.role === "user",
  );
  const person = firstTurn.messages[personIndex];
  assert.ok(person);
  assert.deepEqual(
    person.parts.map((part) => (part.type === "text" ? part.text : part.type)),
    [messageBody(personText)],
    "The person's message is stored byte for byte.",
  );
  const hints = firstTurn.messages.filter(
    (message) => message.signal?.tagName === captureHintSignalType,
  );
  assert.deepEqual(
    foldCommits(firstTurn).state.entities.map(({ name, turn }) => ({
      name,
      turn,
    })),
    [{ name: "Flowbind", turn: person.id }],
    "The commit is recorded against the person's message.",
  );
  assert.deepEqual(
    chat.reopen(firstTurn).map(({ role, parts }) => ({
      role,
      text: parts.flatMap((part) =>
        part.type === "text" ? [petrinautUserMessageText(part.text)] : [],
      ),
    })),
    [
      { role: "user", text: [personText] },
      { role: "assistant", text: ["Noted. How long is release?"] },
    ],
    "The chat shows the person's message and the reply, never the hint.",
  );

  const hintInRequest = (request: ModelRequest) =>
    request.messages.filter((message) => textOf(message).includes(hintTag));
  if (hintOn) {
    assert.equal(hints.length, 1, "One hint in the person's turn.");
    assert.equal(
      firstTurn.messages[personIndex + 1]?.signal?.tagName,
      captureHintSignalType,
      "The hint follows the person's message straight away.",
    );
    for (const request of [first, second]) {
      const index = request.messages.findIndex((message) =>
        textOf(message).includes(hintTag),
      );
      assert.ok(
        index > 0 && textOf(request.messages[index - 1]!).includes(personText),
        "The model reads the hint right after the person's message.",
      );
    }
    const [hint] = hintInRequest(second);
    assert.ok(hint);
    assert.ok(
      textOf(hint).includes(`1  "We quarantine Flowbind on arrival,"`) &&
        textOf(hint).includes('reported ("QA says")'),
      textOf(hint),
    );
  } else {
    assert.equal(hints.length, 0, "No hint with the switch off.");
    assert.ok(
      requests.every((request) => hintInRequest(request).length === 0),
      "No request carries a hint with the switch off.",
    );
  }

  // Turn 2: Ledger comments, which sit outside the interview.
  respond([fauxAssistantMessage([fauxText("Two night crews, noted.")])]);
  await client.wait(
    await client.send({
      message: ledgerCommentsMessage([
        {
          id: "comment-1",
          records: ["e1"],
          quote: "Flowbind",
          text: "There are two kinds of Flowbind.",
        },
      ]),
    }),
  );
  const comments = requests[2];
  assert.ok(comments);
  assert.equal(requests.length, 3);
  assert.ok(
    !comments.system.includes(allowanceInstruction) &&
      !comments.system.includes(selectedId),
    "A turn of Ledger comments carries no allowance and no selection.",
  );
  assert.ok(
    hintInRequest(comments).length === (hintOn ? 1 : 0),
    "A turn of Ledger comments gets no hint of its own.",
  );

  // Turn 3: the person again; the earlier hint is read back unchanged.
  respond([fauxAssistantMessage([fauxText("And after the cold room?")])]);
  await client.wait(
    await client.send({
      message: { kind: "user", body: messageBody(laterText) },
    }),
  );
  const third = requests[3];
  assert.ok(third);
  assert.equal(requests.length, 4);
  if (hintOn) {
    const [earlier, latest] = hintInRequest(third);
    assert.equal(
      textOf(earlier!),
      textOf(hintInRequest(second)[0]!),
      "The next turn holds the earlier hint byte for byte.",
    );
    assert.ok(
      latest &&
        textOf(latest).includes(laterText) &&
        textOf(latest).includes("e1 Flowbind"),
      "The later hint names the entity the first turn recorded.",
    );
  }
  assert.ok(third.system.includes(allowanceInstruction));

  const digest = createHash("sha256")
    .update(JSON.stringify(requests.map(withoutHint)))
    .digest("hex");
  process.stdout.write(`CAPTURE_HINT_REQUESTS ${digest}\n`);
  process.stdout.write(`CAPTURE_HINT_${hintOn ? "ON" : "OFF"}_PASS\n`);
} finally {
  await application.stop();
  rmSync(directory, { recursive: true, force: true });
}
