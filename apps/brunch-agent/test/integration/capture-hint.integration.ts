/**
 * The capture hint through the real built Flue mount with a local scripted
 * model; no provider calls. Spawned by `capture-hint.test.ts` once for each
 * setting of `BRUNCH_CAPTURE_HINT` it covers, unset included, since the
 * built application reads the switch when it loads. A local HTTP server
 * stands in for TypeSafe, reached through the SDK's own base-URL variable,
 * so no run reaches TypeSafe. `CAPTURE_HINT_TYPESAFE_KEY=set` gives the
 * application a key; otherwise any key in the environment is removed.
 * `CAPTURE_HINT_EXPECT` names the mode the setting and key should give
 * (`off`, `parse` or `jev`), and `CAPTURE_HINT_JEV_REPLY` says how the
 * stand-in answers: `answer`, `slow` (after 2 s) or `error` (HTTP 500). Each run prints a digest of its
 * model requests with any hint taken out, so the wrapper can show that the
 * hint is the only difference between the runs. A later turn reads a net
 * through the browser-call routes, settled here as the browser would, so the
 * hint after it compares the Ledger with that net.
 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { zstdDecompressSync } from "node:zlib";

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
  type BrowserCallClaim,
  brunchRoutes,
  brunchSignals,
  brunchTools,
  canonicalContent,
  foldCommits,
  ledgerCommentsMessage,
  petrinautContextualUserMessageBody,
  petrinautSubmissionContext,
  netReaderToolNames,
  petrinautUserMessageText,
} from "@hashintel/brunch-agent";
import { createFlueAiSdkAdapter } from "@local/flue-aisdk-transport";
import { installFauxProvider } from "@local/pi-faux-providers/install-faux-provider";

import { captureHintSignalType } from "../../src/agents/petrinaut/capture/capture-hint.ts";
import { flueConversationId } from "../../src/shared/conversation/identity.ts";
import { loadBuiltBrunchApplication } from "../load-built-application.ts";

import type { AddressInfo } from "node:net";

const hintMode = process.env.CAPTURE_HINT_EXPECT;
assert.ok(
  hintMode === "off" || hintMode === "parse" || hintMode === "jev",
  `CAPTURE_HINT_EXPECT should be off, parse or jev, not ${hintMode}.`,
);
const hintOn = hintMode !== "off";
const jevReply = process.env.CAPTURE_HINT_JEV_REPLY ?? "answer";
const jevAnswers = hintMode === "jev" && jevReply === "answer";
const typesafeKey = "test-typesafe-key";

/** What the stand-in for TypeSafe received: each request's body and headers. */
const jevReceived: {
  readonly body: string;
  readonly headers: Record<string, unknown>;
}[] = [];

/** Answers yes to two questions and no to the rest. */
const jevAnswer = (questions: Record<string, { readonly type: string }>) =>
  Object.fromEntries(
    Object.entries(questions).map(([name, question]) => {
      const yes = [
        "message.msg.answers_pending_question",
        "newThing.s1.new",
      ].includes(name);
      return [
        name,
        question.type === "score"
          ? {
              type: "score",
              score: 0.1,
              confidence: 0.9,
              legend: {},
              probabilities: { "0": 0.95, "1": 0.03, "2": 0.02 },
            }
          : { type: "noul", noul: yes ? 0.9 : 0.05 },
      ];
    }),
  );

const typesafe = createServer((request, response) => {
  const chunks: Buffer[] = [];
  request.on("data", (chunk: Buffer) => chunks.push(chunk));
  request.on("end", () => {
    const raw = Buffer.concat(chunks);
    const body = (
      request.headers["content-encoding"] === "zstd"
        ? zstdDecompressSync(raw)
        : raw
    ).toString("utf8");
    jevReceived.push({ body, headers: { ...request.headers } });
    const reply = () => {
      if (jevReply === "error") {
        response.writeHead(500, { "content-type": "application/json" });
        response.end(JSON.stringify({ detail: "Stand-in failure." }));
        return;
      }
      const { questions } = JSON.parse(body) as {
        questions: Record<string, { type: string }>;
      };
      response.writeHead(200, { "content-type": "application/json" });
      response.end(
        JSON.stringify({
          model: "jev-1.14.0",
          answers: jevAnswer(questions),
          usage: { input_tokens: 1234, output_tokens: 10 },
        }),
      );
    };
    if (jevReply === "slow") setTimeout(reply, 2000);
    else reply();
  });
});
await new Promise<void>((resolve) => {
  typesafe.listen(0, "127.0.0.1", resolve);
});
const { port } = typesafe.address() as AddressInfo;
process.env.TYPESAFE_BASE_URL = `http://127.0.0.1:${port}`;
if (process.env.CAPTURE_HINT_TYPESAFE_KEY === "set")
  process.env.TYPESAFE_API_KEY = typesafeKey;
else delete process.env.TYPESAFE_API_KEY;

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
const conversationUrl = `http://brunch.local/agents/petrinaut/${flueConversationId(identity)}`;
const routerFetch = async (input: RequestInfo | URL, init?: RequestInit) =>
  application.fetch(
    input instanceof Request ? input : new Request(input, init),
  );
const client = createFlueClient({
  url: conversationUrl,
  headers: agentOwnershipHeaders(identity),
  fetch: routerFetch,
});
const binding = {
  conversationId: identity.conversationId,
  documentId: "capture-hint-net",
};

/** A net with a place named after the Ledger's entity and a release parameter. */
const net = {
  places: [
    {
      id: "0b6a3c2e-4f1d-4e8a-9c3b-5d2e1f0a7b61",
      name: "Flowbind in quarantine",
      colorId: null,
      dynamicsEnabled: false,
    },
  ],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [
    {
      id: "7c1d2e3f-5a6b-4c7d-8e9f-0a1b2c3d4e5f",
      name: "Release days",
      variableName: "release_days",
      type: "real",
      defaultValue: "4",
    },
  ],
};

/** Settle the call the server issued to the bound browser with `output`. */
const settleBrowserCall = async (toolCallId: string, output: unknown) => {
  const url = `${conversationUrl}/${brunchRoutes.browserCalls}/${toolCallId}`;
  const bound = canonicalContent(binding);
  let issued: BrowserCallClaim | undefined;
  for (let attempt = 0; attempt < 200 && !issued; attempt++) {
    const response = await routerFetch(
      `${url}?binding=${encodeURIComponent(bound)}`,
      { headers: agentOwnershipHeaders(identity) },
    );
    if (response.ok) issued = (await response.json()) as BrowserCallClaim;
    else await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert.ok(issued, `The server never issued ${toolCallId}.`);
  const settled = await routerFetch(url, {
    method: "POST",
    headers: {
      ...agentOwnershipHeaders(identity),
      "content-type": "application/json",
    },
    body: JSON.stringify({
      capability: issued.capability,
      binding: issued.binding,
      toolName: issued.toolName,
      canonicalInput: issued.input,
      output,
      metadata: { documentRevision: { before: "revision-1" } },
    }),
  });
  assert.ok(settled.ok, `The result was refused (${settled.status}).`);
};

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
      initialData: { binding },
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
    assert.ok(
      textOf(hint).startsWith(`${hintTag} type="${captureHintSignalType}">\n`),
      `The model's hint tag carries no record of how it was made: ${textOf(hint).split("\n", 1)[0]}`,
    );
    const record = firstTurn.messages[personIndex + 1]?.signal?.attributes;
    if (hintMode === "parse") {
      assert.equal(record, undefined, "A parse hint carries no record.");
      assert.equal(jevReceived.length, 0, "Jev was not asked.");
    } else if (jevAnswers) {
      assert.ok(
        textOf(hint).includes(
          "~ something not yet in the Ledger may be named here",
        ) && textOf(hint).includes("~ may answer a question you asked"),
        textOf(hint),
      );
      assert.equal(record?.mode, "jev", JSON.stringify(record));
      assert.equal(record["jev-requests"], "1");
      assert.equal(record["jev-tokens"], "1234");
      const [received] = jevReceived;
      assert.ok(received, "Jev was asked.");
      const { state } = JSON.parse(received.body) as {
        state: Record<string, unknown>;
      };
      assert.equal(state.user_message, personText);
      assert.deepEqual(state.spans, [
        "We quarantine Flowbind on arrival,",
        "for about 4 days.",
        "QA says it rarely fails.",
      ]);
      assert.equal(state.previous_user_message, null);
      assert.ok(
        !received.body.includes(typesafeKey),
        "No credential in the request's body.",
      );
    } else {
      assert.ok(
        textOf(hint).includes("Generated by a parser.") &&
          !textOf(hint).includes("~ "),
        textOf(hint),
      );
      assert.equal(record?.mode, "parse", JSON.stringify(record));
      assert.equal(
        record.reason,
        jevReply === "slow" ? "timeout" : "http-500",
        JSON.stringify(record),
      );
    }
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
  if (jevAnswers) {
    assert.equal(
      jevReceived.length,
      2,
      "Jev is asked once for each message from the person, never for Ledger comments.",
    );
    const { state } = JSON.parse(jevReceived[1]!.body) as {
      state: Record<string, unknown>;
    };
    assert.equal(state.previous_user_message, personText);
    assert.ok(
      String(state.assistant_message).includes("Noted. How long is release?"),
      String(state.assistant_message),
    );
    assert.deepEqual(state.known_entities, { e1: "Flowbind (resource)" });
  }
  assert.ok(third.system.includes(allowanceInstruction));

  // Turn 4: the model reads the net the browser holds.
  respond([
    fauxAssistantMessage(
      [fauxToolCall(netReaderToolNames.structure, {}, { id: "read-net" })],
      { stopReason: "toolUse" },
    ),
    fauxAssistantMessage([fauxText("The net holds quarantine.")]),
  ]);
  const reading = await client.send({
    message: { kind: "user", body: messageBody("What does the net hold?") },
  });
  await settleBrowserCall("read-net", {
    title: "Flowbind",
    definition: net,
    extensions: {},
  });
  await client.wait(reading);
  assert.equal(requests.length, 6);

  // Turn 5: the hint now compares the Ledger and this message with the net,
  // whose one parameter nothing reads.
  const valuesText =
    "Release takes 4 days, and the cold room holds 12 pallets.";
  respond([fauxAssistantMessage([fauxText("Twelve pallets, noted.")])]);
  await client.wait(
    await client.send({
      message: { kind: "user", body: messageBody(valuesText) },
    }),
  );
  const fifth = requests[6];
  assert.ok(fifth);
  assert.equal(requests.length, 7);
  if (hintOn) {
    const latest = hintInRequest(fifth).at(-1);
    assert.ok(
      latest && textOf(latest).includes(`1  "Release takes 4 days,"`),
      latest && textOf(latest),
    );
    const hint = textOf(latest);
    assert.ok(
      hint.includes(
        "The net so far: 1 place · 0 transitions · 0 types · 0 equations · 1 parameter (0 read) · 0 metrics · 0 scenarios · no initial state set",
      ) &&
        hint.includes(
          '- "4 days" (this message): only in parameter `release_days`, which nothing seems to read yet',
        ) &&
        hint.includes('- "12 pallets" (this message)') &&
        hint.includes("Parameters nothing seems to read yet: `release_days`") &&
        !hint.includes("e1 Flowbind (resource)"),
      hint,
    );
    assert.ok(
      textOf(hintInRequest(fifth)[0]!).includes(
        "The net so far: none yet; 1 value and 0 entities wait for one.",
      ),
      "A hint before the first net says none exists yet.",
    );
  }

  assert.equal(
    jevReceived.length > 0,
    hintMode === "jev",
    `Jev is asked only in jev mode; it was asked ${jevReceived.length} times in ${hintMode} mode.`,
  );
  process.stdout.write(`CAPTURE_HINT_MODE ${hintMode}\n`);
  const digest = createHash("sha256")
    .update(JSON.stringify(requests.map(withoutHint)))
    .digest("hex");
  process.stdout.write(`CAPTURE_HINT_REQUESTS ${digest}\n`);
  process.stdout.write(`CAPTURE_HINT_${hintOn ? "ON" : "OFF"}_PASS\n`);
} finally {
  typesafe.closeAllConnections();
  typesafe.close();
  await application.stop();
  rmSync(directory, { recursive: true, force: true });
}
