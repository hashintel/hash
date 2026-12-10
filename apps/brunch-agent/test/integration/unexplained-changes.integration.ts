/**
 * The end-of-turn check for net changes no reflection names, through the real
 * built Flue mount with a local scripted model and a scripted browser; no
 * provider calls. The model reads the net, adds a place and replies without a
 * reflection; the host appends one signal listing the place; the model
 * records a reflection and ends the turn. Prints the facts the test checks.
 */
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
  type JsonObject,
  type TranscriptContext,
} from "@earendil-works/pi-ai";
import { createFlueClient } from "@flue/sdk";

import {
  agentOwnershipHeaders,
  brunchRoutes,
  brunchSignals,
  brunchTools,
  canonicalContent,
  foldCommits,
  turnIdsOf,
  type BrowserCallClaim,
} from "@hashintel/brunch-agent";
import {
  getLatestNetDefinitionToolName,
  toPetrinautId,
} from "@hashintel/petrinaut-core";
import { createFlueAiSdkAdapter } from "@local/flue-aisdk-transport";
import { installFauxProvider } from "@local/pi-faux-providers/install-faux-provider";

import { flueConversationId } from "../../src/shared/conversation/identity.ts";
import { loadBuiltBrunchApplication } from "../load-built-application.ts";

const directory = mkdtempSync(join(tmpdir(), "brunch-unexplained-"));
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
  actorKey: "unexplained-owner",
  conversationId: `unexplained-${crypto.randomUUID()}`,
};
const binding = { conversationId: identity.conversationId, documentId: "X" };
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

/** Claims the browser call once the server issues it, then settles it with `result`. */
const settle = async (
  toolCallId: string,
  result: (claim: BrowserCallClaim) => { output: unknown; metadata: unknown },
) => {
  const route = `${conversationUrl}/${brunchRoutes.browserCalls}/${toolCallId}`;
  let issued: BrowserCallClaim | undefined;
  for (let attempt = 0; attempt < 400 && !issued; attempt++) {
    const claimed = await routerFetch(
      `${route}?binding=${encodeURIComponent(canonicalContent(binding))}`,
      { headers: agentOwnershipHeaders(identity) },
    );
    if (claimed.ok) issued = (await claimed.json()) as BrowserCallClaim;
    else await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert(issued, `${toolCallId} was never issued.`);
  const settled = await routerFetch(route, {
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
      ...result(issued),
    }),
  });
  assert.equal(settled.status, 200, await settled.text());
  return issued;
};

const queue = {
  id: toPetrinautId("queue"),
  name: "Queue",
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
};
const net = (places: (typeof queue)[]) => ({
  places,
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
});
const contextText = (context: TranscriptContext) => JSON.stringify(context);

try {
  let signalContext: string | undefined;
  faux.setResponses([
    () =>
      fauxAssistantMessage(
        [fauxToolCall(getLatestNetDefinitionToolName, {}, { id: "read-1" })],
        { stopReason: "toolUse" },
      ),
    () =>
      fauxAssistantMessage(
        [
          fauxToolCall(
            "addPlace",
            {
              id: "queue",
              name: "Queue",
              colorId: null,
              dynamicsEnabled: false,
              x: 0,
              y: 0,
            },
            { id: "add-queue" },
          ),
        ],
        { stopReason: "toolUse" },
      ),
    () => fauxAssistantMessage([fauxText("I added a Queue place.")]),
    (context) => {
      signalContext = contextText(context);
      return fauxAssistantMessage(
        [
          fauxToolCall(
            brunchTools.ledgerCommit,
            {
              entries: [
                [
                  "reflection/create",
                  {
                    text: "The Queue place holds the cases waiting.",
                    netElements: [{ kind: "place", id: queue.id }],
                  },
                ],
              ],
              endTurn: true,
            } as unknown as JsonObject,
            { id: "commit-after-signal" },
          ),
        ],
        { stopReason: "toolUse" },
      );
    },
    () => fauxAssistantMessage([fauxText("An unscripted extra step.")]),
  ]);
  const before = faux.state.callCount;
  const admission = await client.send({
    initialData: { binding },
    message: { kind: "user", body: "Cases wait in a queue." },
  });
  await settle("read-1", () => ({
    output: { title: "Net", definition: net([]) },
    metadata: { documentRevision: { before: "revision-1" } },
  }));
  await settle("add-queue", () => ({
    output: { title: "Added place Queue", applied: true },
    metadata: {
      documentRevision: { before: "revision-1", after: "revision-2" },
      readBack: net([queue]),
    },
  }));
  await client.wait(admission);
  const modelCalls = faux.state.callCount - before;

  const history = await client.history();
  const signals = history.messages.filter(
    (message) =>
      message.role === "system" &&
      message.signal?.tagName === brunchSignals.unexplainedChanges,
  );
  const assistantMessages = history.messages.filter(
    (message) => message.role === "assistant",
  );
  const commitPart = history.messages
    .flatMap((message) => message.parts)
    .find(
      (part) =>
        "toolCallId" in part && part.toolCallId === "commit-after-signal",
    ) as { output?: { status?: string } } | undefined;
  const ledger = foldCommits(history);
  const reflectionTurns = ledger.state.reflections.map(({ turn }) => turn);

  // The chat panel reopens history through this transport, with Brunch's
  // user signals; nothing else turns a stored message into a shown one.
  const shown = createFlueAiSdkAdapter({
    clientToolNames: new Set(),
    userSignalTags: new Set([brunchSignals.ledgerComments]),
  }).reopen(history);
  const facts = {
    modelCalls,
    signalCount: signals.length,
    signal: signals.map(({ purpose, display, signal }) => ({
      purpose,
      display,
      tagName: signal?.tagName,
    })),
    signalInModelRequest:
      signalContext?.includes(brunchSignals.unexplainedChanges) === true ||
      signalContext?.includes("no reflection names them") === true,
    messageSequence: history.messages.map(({ role, purpose }) => [
      role,
      purpose,
    ]),
    assistantMessages: assistantMessages.length,
    commitStatus: commitPart?.output?.status,
    turnIds: turnIdsOf(history),
    reflectionTurns,
    shownRoles: shown.map(({ role }) => role),
    shownSignalText: JSON.stringify(shown).includes("no reflection names them"),
  };
  process.stdout.write(`UNEXPLAINED_FACTS ${JSON.stringify(facts)}\n`);

  assert.equal(facts.signalCount, 1, "The host appends one signal.");
  assert(facts.signalInModelRequest, "The model's next request carries it.");
  assert.equal(facts.commitStatus, "recorded");
  assert.equal(
    modelCalls,
    4,
    "The commit with endTurn after the signal ends the turn.",
  );
  assert.deepEqual(facts.turnIds, [history.messages[0]?.id]);
  assert.deepEqual(reflectionTurns, [history.messages[0]?.id]);
  assert.deepEqual(facts.shownRoles, ["user", "assistant"]);
  assert(!facts.shownSignalText, "The chat shows no part of the signal.");

  // A turn that changes the net, offers answers on its own (which leaves the
  // turn open) and then stops with a reply and no commit: the check runs at
  // that stop, after offer_answers, and the turn ends after one more reply.
  const exit = { ...queue, id: toPetrinautId("exit"), name: "Exit" };
  let offerSignalContext: string | undefined;
  faux.setResponses([
    () =>
      fauxAssistantMessage(
        [
          fauxToolCall(
            "addPlace",
            {
              id: "exit",
              name: "Exit",
              colorId: null,
              dynamicsEnabled: false,
              x: 0,
              y: 0,
            },
            { id: "add-exit" },
          ),
        ],
        { stopReason: "toolUse" },
      ),
    () =>
      fauxAssistantMessage(
        [
          fauxText("I added an Exit place."),
          fauxToolCall(
            brunchTools.offerAnswers,
            {
              questions: [
                {
                  kind: "choose",
                  label: "Leaving",
                  text: "Do customers leave from the queue?",
                  options: [{ label: "Yes" }, { label: "No" }],
                },
              ],
            } as unknown as JsonObject,
            { id: "offer-after-change" },
          ),
        ],
        { stopReason: "toolUse" },
      ),
    () => fauxAssistantMessage([fauxText("Tell me when customers leave.")]),
    (context) => {
      offerSignalContext = contextText(context);
      return fauxAssistantMessage([fauxText("Nothing more to add.")]);
    },
    () => fauxAssistantMessage([fauxText("An unscripted extra step.")]),
  ]);
  const beforeOffer = faux.state.callCount;
  const offerAdmission = await client.send({
    message: { kind: "user", body: "Customers also leave." },
  });
  await settle("add-exit", () => ({
    output: { title: "Added place Exit", applied: true },
    metadata: {
      documentRevision: { before: "revision-2", after: "revision-3" },
      readBack: net([queue, exit]),
    },
  }));
  await client.wait(offerAdmission);
  const offerHistory = await client.history();
  const offerTurnSignals = offerHistory.messages
    .slice(history.messages.length)
    .filter(
      (message) =>
        message.role === "system" &&
        message.signal?.tagName === brunchSignals.unexplainedChanges,
    );
  const offerFacts = {
    modelCalls: faux.state.callCount - beforeOffer,
    signalCount: offerTurnSignals.length,
    signalBody: offerTurnSignals
      .flatMap((message) => message.parts)
      .map((part) => ("text" in part ? part.text : ""))
      .join(""),
    signalInModelRequest:
      offerSignalContext?.includes("no reflection names them") === true,
  };
  process.stdout.write(
    `UNEXPLAINED_AFTER_OFFER_FACTS ${JSON.stringify(offerFacts)}\n`,
  );
  assert.equal(offerFacts.signalCount, 1, "One signal after offer_answers.");
  assert(offerFacts.signalBody.includes(exit.id), "It lists the Exit place.");
  assert(offerFacts.signalInModelRequest, "The next request carries it.");
  assert.equal(
    offerFacts.modelCalls,
    4,
    "A reply after the signal ends the turn; the check does not run again.",
  );
  process.stdout.write("UNEXPLAINED_PASS\n");
} finally {
  await application.stop();
  rmSync(directory, { recursive: true, force: true });
}
