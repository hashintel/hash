/**
 * The end-of-turn commit check through the real built Flue mount with a local
 * scripted model; no provider calls. Spawned by `commit-check.test.ts` once
 * for each setting of `BRUNCH_COMMIT_CHECK`, since the built application reads
 * the switch when it loads. The check is on unless the variable is `false`.
 */
import assert from "node:assert/strict";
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
  offerIn,
  petrinautContextualUserMessageBody,
  petrinautSubmissionContext,
  petrinautUserMessageText,
} from "@hashintel/brunch-agent";
import { createFlueAiSdkAdapter } from "@local/flue-aisdk-transport";
import { installFauxProvider } from "@local/pi-faux-providers/install-faux-provider";

import { commitCheckSignalType } from "../../src/agents/petrinaut/commit-check.ts";
import { flueConversationId } from "../../src/shared/conversation/identity.ts";
import { loadBuiltBrunchApplication } from "../load-built-application.ts";

const checkOn = process.env.BRUNCH_COMMIT_CHECK !== "false";

const directory = mkdtempSync(join(tmpdir(), "brunch-commit-check-"));
process.env.NODE_ENV = "test";
process.env.OTEL_SDK_DISABLED = "true";
process.env.BRUNCH_DEV_DB_PATH = join(directory, "conversation.db");
process.env.BRUNCH_DB_KIND = "sqlite";
process.env.BRUNCH_CHAT_MODEL = "openai/gpt-5.5-2026-04-23";
process.env.BRUNCH_STEP_A_ACCOUNTING = "";
// The capture hint has its own test; off here, so no run asks TypeSafe.
process.env.BRUNCH_CAPTURE_HINT = "off";
delete process.env.HASH_OTLP_ENDPOINT;

const faux = fauxProvider({ provider: "openai" });
installFauxProvider(faux.provider);
const application = await loadBuiltBrunchApplication();

const clientFor = (conversation: string) => {
  const identity = {
    actorKey: "commit-check-owner",
    conversationId: `commit-check-${conversation}-${crypto.randomUUID()}`,
  };
  return createFlueClient({
    url: `http://brunch.local/agents/petrinaut/${flueConversationId(identity)}`,
    headers: agentOwnershipHeaders(identity),
    fetch: async (input, init) =>
      application.fetch(
        input instanceof Request ? input : new Request(input, init),
      ),
  });
};
type Client = ReturnType<typeof clientFor>;

const personText = "We quarantine Flowbind on arrival.";
const allowanceInstruction = "Interview length:";
const message = petrinautContextualUserMessageBody({
  userText: personText,
  diagnosticsContext: "",
  submissionContext: petrinautSubmissionContext({
    interviewBudget: {
      level: "standard",
      questionCap: 6,
      asked: 2,
      remaining: 4,
    },
  }),
});

/** What one model request of the turn was sent. */
type ModelRequest = { readonly lastText: string; readonly allowance: boolean };

const lastUserText = (context: TranscriptContext): string => {
  const last = context.messages.at(-1);
  if (last?.role !== "user") return "";
  return typeof last.content === "string"
    ? last.content
    : last.content
        .flatMap((part) => (part.type === "text" ? [part.text] : []))
        .join("");
};

/** Sends the person's message and answers the turn's model requests in order. */
const turn = async (client: Client, responses: AssistantMessage[]) => {
  const requests: ModelRequest[] = [];
  faux.setResponses([
    ...responses.map((response): FauxResponseStep => (context) => {
      requests.push({
        lastText: lastUserText(context),
        allowance: getCurrentSystemPrompt(context.messages).includes(
          allowanceInstruction,
        ),
      });
      return response;
    }),
    fauxAssistantMessage([fauxText("An unscripted extra step.")]),
  ]);
  await client.wait(
    await client.send({ message: { kind: "user", body: message } }),
  );
  const history = await client.history();
  return {
    requests,
    history,
    signals: history.messages.filter(
      (each) => each.signal?.tagName === commitCheckSignalType,
    ),
  };
};

const entity = (name: string) =>
  [
    "entity/create",
    { name, kind: "resource", origin: "stated", status: "confirmed" },
  ] as unknown as JsonObject;
const commit = (id: string) =>
  fauxToolCall(
    brunchTools.ledgerCommit,
    { entries: [entity("Flowbind")], endTurn: true } as unknown as JsonObject,
    { id },
  );
const offer = fauxToolCall(
  brunchTools.offerAnswers,
  {
    questions: [
      {
        kind: "choose",
        label: "Quarantine",
        text: "How long does quarantine last?",
        options: [{ label: "A day" }, { label: "A week" }],
      },
    ],
  },
  { id: "offer" },
);
const reply = fauxText("Thanks. How long does quarantine last?");
/** What the chat shows, by the rules Brunch's own adapter uses. */
const chat = createFlueAiSdkAdapter({
  clientToolNames: new Set(),
  userSignalTags: new Set([brunchSignals.ledgerComments]),
});

try {
  // A turn that replies without a commit.
  const uncommitted = await turn(clientFor("uncommitted"), [
    fauxAssistantMessage([reply]),
    fauxAssistantMessage([commit("commit-after-check")], {
      stopReason: "toolUse",
    }),
  ]);
  if (checkOn) {
    assert.equal(uncommitted.signals.length, 1, "One signal in the turn.");
    assert.equal(
      uncommitted.requests.length,
      2,
      "The commit after the signal ends the turn with one more request.",
    );
    const [first, continuation] = uncommitted.requests;
    assert.ok(first && continuation);
    assert.ok(
      continuation.lastText.includes(`<${commitCheckSignalType}`),
      "The next request carries the signal.",
    );
    assert.ok(
      first.allowance && continuation.allowance,
      "The continuation request still carries the allowance instruction.",
    );
    const opening = uncommitted.history.messages.find(
      (each) => each.role === "user",
    );
    assert.deepEqual(
      foldCommits(uncommitted.history).state.entities.map(
        ({ name, turn: anchor }) => ({ name, anchor }),
      ),
      [{ name: "Flowbind", anchor: opening?.id }],
      "The commit is recorded against the person's message.",
    );
    assert.deepEqual(
      chat.reopen(uncommitted.history).map(({ role, parts }) => ({
        role,
        text: parts.flatMap((part) =>
          part.type === "text" ? [petrinautUserMessageText(part.text)] : [],
        ),
      })),
      [
        { role: "user", text: [personText] },
        { role: "assistant", text: [reply.text] },
      ],
      "The chat shows the person's message and one reply, not the signal.",
    );

    // A continuation that writes again joins the same reply, so the interview
    // counts one reply for the turn.
    const repeated = await turn(clientFor("repeated"), [
      fauxAssistantMessage([reply]),
      fauxAssistantMessage([fauxText("Recorded."), commit("commit-repeated")], {
        stopReason: "toolUse",
      }),
    ]);
    assert.deepEqual(
      repeated.history.messages
        .filter((each) => each.role === "assistant")
        .map(({ parts }) =>
          parts.flatMap((part) => (part.type === "text" ? [part.text] : [])),
        ),
      [[reply.text, "Recorded."]],
    );

    // A continuation that again ends without a commit: the check finds its
    // own signal in history and lets the turn end.
    const unheeded = await turn(clientFor("unheeded"), [
      fauxAssistantMessage([reply]),
      fauxAssistantMessage([fauxText("Nothing to record.")]),
    ]);
    assert.deepEqual(
      unheeded.history.settlements.map(({ outcome }) => outcome),
      ["completed"],
      "The response settles.",
    );
    assert.equal(unheeded.signals.length, 1, "The check speaks once.");
    assert.equal(
      unheeded.requests.length,
      2,
      "The turn ends at the next stop point without another request.",
    );
  } else {
    assert.equal(
      uncommitted.signals.length,
      0,
      "No signal with the check off.",
    );
    assert.equal(uncommitted.requests.length, 1, "The reply ends the turn.");
  }

  // A turn whose reply commits and closes.
  const committed = await turn(clientFor("committed"), [
    fauxAssistantMessage([reply, commit("commit-closing")], {
      stopReason: "toolUse",
    }),
  ]);
  assert.equal(committed.signals.length, 0, "A committed turn has no signal.");
  assert.equal(committed.requests.length, 1, "A committed turn costs nothing.");

  // A turn that docks questions without a commit.
  const docked = await turn(clientFor("docked"), [
    fauxAssistantMessage([reply, offer], { stopReason: "toolUse" }),
    fauxAssistantMessage([]),
    fauxAssistantMessage([commit("commit-docked")], { stopReason: "toolUse" }),
  ]);
  assert.equal(
    offerIn(
      docked.history.messages.findLast((each) => each.role === "assistant")
        ?.parts ?? [],
    )?.questions.length,
    1,
    "The questions stay docked.",
  );
  assert.equal(docked.signals.length, checkOn ? 1 : 0);
  assert.equal(docked.requests.length, checkOn ? 3 : 2);

  process.stdout.write(`COMMIT_CHECK_${checkOn ? "ON" : "OFF"}_PASS\n`);
} finally {
  await application.stop();
  rmSync(directory, { recursive: true, force: true });
}
