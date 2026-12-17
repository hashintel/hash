/**
 * The end-of-turn check for net changes no reflection names, through the real
 * built Flue mount with a local scripted model and a scripted browser; no
 * provider calls. The model reads the net, adds a place and replies without a
 * reflection; the host appends one signal listing the place; the model
 * records a reflection and ends the turn. A place added after the signal
 * brings a second signal that lists only it, as does an arc added under a
 * transition the first signal listed with another arc. Every continuation the
 * signal starts, alone or beside the commit check's in one finish, still reads
 * the allowance and selection the person's message carried. The HASH agent, reached as HASH's
 * page reaches it with a stand-in for hash-api, appends the same signal, and
 * its continuation still reads the allowance the person's message carried.
 * Prints the facts the test checks.
 */
import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  fauxAssistantMessage,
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
  brunchRoutes,
  brunchSignals,
  brunchTools,
  canonicalContent,
  foldCommits,
  hashProcessEditorId,
  petrinautContextualUserMessageBody,
  petrinautSubmissionContext,
  turnIdsOf,
  type BrowserCallClaim,
} from "@hashintel/brunch-agent";
import {
  getLatestNetDefinitionToolName,
  toPetrinautId,
} from "@hashintel/petrinaut-core";
import { createFlueAiSdkAdapter } from "@local/flue-aisdk-transport";
import { installFauxProvider } from "@local/pi-faux-providers/install-faux-provider";

import { commitCheckSignalType } from "../../src/agents/petrinaut/commit-check.ts";
import { brunchEnv } from "../../src/env.ts";
import { flueConversationId } from "../../src/shared/conversation/identity.ts";
import { loadBuiltBrunchApplication } from "../load-built-application.ts";

import type { AddressInfo } from "node:net";

const directory = mkdtempSync(join(tmpdir(), "brunch-unexplained-"));
process.env.NODE_ENV = "test";
process.env.OTEL_SDK_DISABLED = "true";
process.env.BRUNCH_DEV_DB_PATH = join(directory, "conversation.db");
process.env.BRUNCH_DB_KIND = "sqlite";
process.env.BRUNCH_CHAT_MODEL = "openai/gpt-5.5-2026-04-23";
process.env.BRUNCH_STEP_A_ACCOUNTING = "";
delete process.env.HASH_OTLP_ENDPOINT;

// A stand-in for hash-api: every session it is asked about is the same signed-in user's.
const hashWebId = "unexplained-web";
const hashApi = createServer((_request, response) => {
  response.writeHead(200, { "content-type": "application/json" }).end(
    JSON.stringify({
      data: {
        sessionAccount: { webId: hashWebId, accountSignupComplete: true },
      },
    }),
  );
});
hashApi.listen(0, "127.0.0.1");
await once(hashApi, "listening");
process.env[brunchEnv.apiOrigin] =
  `http://127.0.0.1:${(hashApi.address() as AddressInfo).port}`;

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

/** One agent's conversation as the browser reaches it: its URL, the headers its route reads and its binding. */
interface BrowserTarget {
  readonly url: string;
  readonly headers: Record<string, string>;
  readonly binding: { conversationId: string; documentId: string };
}
const website: BrowserTarget = {
  url: conversationUrl,
  headers: agentOwnershipHeaders(identity),
  binding,
};

/** Claims the browser call once the server issues it, then settles it with `result`. */
const settle = async (
  toolCallId: string,
  result: (claim: BrowserCallClaim) => { output: unknown; metadata: unknown },
  target: BrowserTarget = website,
) => {
  const route = `${target.url}/${brunchRoutes.browserCalls}/${toolCallId}`;
  let issued: BrowserCallClaim | undefined;
  for (let attempt = 0; attempt < 400 && !issued; attempt++) {
    const claimed = await routerFetch(
      `${route}?binding=${encodeURIComponent(canonicalContent(target.binding))}`,
      { headers: target.headers },
    );
    if (claimed.ok) issued = (await claimed.json()) as BrowserCallClaim;
    else await new Promise((resolve) => setTimeout(resolve, 25));
  }
  assert(issued, `${toolCallId} was never issued.`);
  const settled = await routerFetch(route, {
    method: "POST",
    headers: { ...target.headers, "content-type": "application/json" },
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
                    netElements: [{ id: queue.id }],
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

  // A turn that changes the net, stops, reads the signal and changes the net
  // again before stopping: the check runs again and lists only the new place,
  // and the turn ends at the next stop, which changed nothing.
  const entry = { ...queue, id: toPetrinautId("entry"), name: "Entry" };
  const desk = { ...queue, id: toPetrinautId("desk"), name: "Desk" };
  const addPlaceCall = (id: string, name: string, callId: string) =>
    fauxAssistantMessage(
      [
        fauxToolCall(
          "addPlace",
          { id, name, colorId: null, dynamicsEnabled: false, x: 0, y: 0 },
          { id: callId },
        ),
      ],
      { stopReason: "toolUse" },
    );
  faux.setResponses([
    () => addPlaceCall("entry", "Entry", "add-entry"),
    () => fauxAssistantMessage([fauxText("I added an Entry place.")]),
    () => addPlaceCall("desk", "Desk", "add-desk"),
    () => fauxAssistantMessage([fauxText("I added a Desk place too.")]),
    () => fauxAssistantMessage([fauxText("Nothing more to add.")]),
    () => fauxAssistantMessage([fauxText("An unscripted extra step.")]),
  ]);
  const beforeAgain = faux.state.callCount;
  const againAdmission = await client.send({
    message: { kind: "user", body: "Cases enter and reach a desk." },
  });
  await settle("add-entry", () => ({
    output: { title: "Added place Entry", applied: true },
    metadata: {
      documentRevision: { before: "revision-3", after: "revision-4" },
      readBack: net([queue, exit, entry]),
    },
  }));
  await settle("add-desk", () => ({
    output: { title: "Added place Desk", applied: true },
    metadata: {
      documentRevision: { before: "revision-4", after: "revision-5" },
      readBack: net([queue, exit, entry, desk]),
    },
  }));
  await client.wait(againAdmission);
  const againHistory = await client.history();
  const againSignalBodies = againHistory.messages
    .slice(offerHistory.messages.length)
    .filter(
      (message) =>
        message.role === "system" &&
        message.signal?.tagName === brunchSignals.unexplainedChanges,
    )
    .map((message) =>
      message.parts.map((part) => ("text" in part ? part.text : "")).join(""),
    );
  const againFacts = {
    modelCalls: faux.state.callCount - beforeAgain,
    signalCount: againSignalBodies.length,
    firstListsEntry: againSignalBodies[0]?.includes(entry.id) === true,
    secondListsDesk: againSignalBodies[1]?.includes(desk.id) === true,
    secondListsEntry: againSignalBodies[1]?.includes(entry.id) === true,
  };
  process.stdout.write(
    `UNEXPLAINED_AGAIN_FACTS ${JSON.stringify(againFacts)}\n`,
  );
  assert.equal(againFacts.signalCount, 2, "A new change brings a new signal.");
  assert(againFacts.firstListsEntry, "The first signal lists the Entry place.");
  assert(againFacts.secondListsDesk, "The second lists the Desk place.");
  assert(!againFacts.secondListsEntry, "The second lists only the new place.");
  assert.equal(
    againFacts.modelCalls,
    5,
    "A stop with no new change ends the turn.",
  );

  // A turn that adds an arc, stops, reads the signal and adds a second arc
  // under the same transition: the check runs again and lists the transition
  // with only the new arc.
  const serveWith = (placeIds: string[]) => ({
    ...net([queue, exit, entry, desk]),
    transitions: [
      {
        id: toPetrinautId("serve"),
        name: "Serve",
        inputArcs: placeIds.map((placeId) => ({
          endpoint: { kind: "place", placeId },
          weight: 1,
          type: "standard",
        })),
        outputArcs: [],
        lambdaType: "predicate",
        lambdaCode: "return true;",
        transitionKernelCode: "",
      },
    ],
  });
  const addArcCall = (placeId: string, callId: string) =>
    fauxAssistantMessage(
      [
        fauxToolCall(
          "addArc",
          {
            transitionId: "serve",
            arcDirection: "input",
            placeId,
            weight: 1,
            type: "standard",
          },
          { id: callId },
        ),
      ],
      { stopReason: "toolUse" },
    );
  faux.setResponses([
    () => addArcCall("queue", "arc-queue"),
    () => fauxAssistantMessage([fauxText("Serve takes from the Queue.")]),
    () => addArcCall("desk", "arc-desk"),
    () => fauxAssistantMessage([fauxText("Serve takes from the Desk too.")]),
    () => fauxAssistantMessage([fauxText("Nothing more to add.")]),
    () => fauxAssistantMessage([fauxText("An unscripted extra step.")]),
  ]);
  const beforeArcs = faux.state.callCount;
  const arcsAdmission = await client.send({
    message: { kind: "user", body: "Serving takes from the queue and desk." },
  });
  await settle("arc-queue", () => ({
    output: { title: "Added arc", applied: true },
    metadata: {
      documentRevision: { before: "revision-5", after: "revision-6" },
      readBack: serveWith([queue.id]),
    },
  }));
  await settle("arc-desk", () => ({
    output: { title: "Added arc", applied: true },
    metadata: {
      documentRevision: { before: "revision-6", after: "revision-7" },
      readBack: serveWith([queue.id, desk.id]),
    },
  }));
  await client.wait(arcsAdmission);
  const arcsHistory = await client.history();
  const arcIdsBySignal = arcsHistory.messages
    .slice(againHistory.messages.length)
    .filter(
      (message) =>
        message.role === "system" &&
        message.signal?.tagName === brunchSignals.unexplainedChanges,
    )
    .map((message) => {
      const body = JSON.parse(
        message.parts.map((part) => ("text" in part ? part.text : "")).join(""),
      ) as { unexplainedChanges: { arcs?: number; arcIds?: string[] }[] };
      return body.unexplainedChanges.flatMap((entry) => entry.arcIds ?? []);
    });
  const arcsFacts = {
    modelCalls: faux.state.callCount - beforeArcs,
    signalCount: arcIdsBySignal.length,
    arcIdsBySignal,
  };
  process.stdout.write(`UNEXPLAINED_ARCS_FACTS ${JSON.stringify(arcsFacts)}\n`);
  assert.equal(
    arcsFacts.signalCount,
    2,
    "An arc added under a transition the first signal listed brings a second signal.",
  );
  const [firstArcIds = [], secondArcIds = []] = arcIdsBySignal;
  assert.equal(firstArcIds.length, 1, "The first lists one arc.");
  assert.equal(secondArcIds.length, 1, "The second lists one arc.");
  assert(
    secondArcIds.every((id) => !firstArcIds.includes(id)),
    "The second lists only the new arc.",
  );
  assert.equal(
    arcsFacts.modelCalls,
    5,
    "A stop with no new change ends the turn.",
  );

  // The person's message carries an interview allowance and a selection.
  // Flue re-renders the agent at each tool step from the latest delivery,
  // which after an append is the last signal appended, so every request after
  // a tool step in the end-of-turn signal's continuation must still read
  // both, whether the signal comes alone, beside the commit check's in one
  // finish, or alone again in a later finish of the same response.
  const selected = "place-selected";
  const allowanceInstruction = "Interview length:";
  const contextualBody = (userText: string) =>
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
        selection: [{ type: "place", id: selected }],
      }),
    });
  const contextualConversation = (name: string) => {
    const contextualIdentity = {
      actorKey: "unexplained-owner",
      conversationId: `unexplained-${name}-${crypto.randomUUID()}`,
    };
    const target: BrowserTarget = {
      url: `http://brunch.local/agents/petrinaut/${flueConversationId(contextualIdentity)}`,
      headers: agentOwnershipHeaders(contextualIdentity),
      binding: {
        conversationId: contextualIdentity.conversationId,
        documentId: "X",
      },
    };
    return {
      target,
      client: createFlueClient({
        url: target.url,
        headers: target.headers,
        fetch: routerFetch,
      }),
    };
  };
  /** Each request's system prompt and context, recorded as the faux model answers it. */
  const recordingRequests = (
    responses: (() => ReturnType<typeof fauxAssistantMessage>)[],
  ) => {
    const requests: { system: string; context: string }[] = [];
    faux.setResponses(
      [
        ...responses,
        () => fauxAssistantMessage([fauxText("An unscripted extra step.")]),
      ].map((respond) => (context: TranscriptContext) => {
        requests.push({
          system: getCurrentSystemPrompt(context.messages),
          context: contextText(context),
        });
        return respond();
      }),
    );
    return requests;
  };
  const keepsSubmissionContext = (system: string) =>
    system.includes(allowanceInstruction) &&
    system.includes("remaining: 4") &&
    system.includes(selected);
  const signalTagsOf = (messages: { signal?: { tagName?: string } }[]) =>
    messages.flatMap((message) =>
      message.signal?.tagName === undefined ? [] : [message.signal.tagName],
    );
  const pingCall = (callId: string) =>
    fauxAssistantMessage([fauxToolCall(brunchTools.ping, {}, { id: callId })], {
      stopReason: "toolUse",
    });
  const readNet = (callId: string) =>
    fauxAssistantMessage(
      [fauxToolCall(getLatestNetDefinitionToolName, {}, { id: callId })],
      { stopReason: "toolUse" },
    );

  // The end-of-turn signal alone: the turn committed before it changed the
  // net, so the commit check stays silent and only this signal continues it,
  // with a tool step before the reply that ends the turn.
  const alone = contextualConversation("alone");
  const aloneRequests = recordingRequests([
    () =>
      fauxAssistantMessage(
        [
          fauxToolCall(
            brunchTools.ledgerCommit,
            {
              entries: [
                [
                  "entity/create",
                  {
                    name: "Queue",
                    kind: "resource",
                    origin: "stated",
                    status: "confirmed",
                  },
                ],
              ],
            } as unknown as JsonObject,
            { id: "alone-commit" },
          ),
        ],
        { stopReason: "toolUse" },
      ),
    () => readNet("alone-read"),
    () => addPlaceCall("queue", "Queue", "alone-add-queue"),
    () => fauxAssistantMessage([fauxText("I added a Queue place.")]),
    () => pingCall("alone-ping"),
    () => fauxAssistantMessage([fauxText("Nothing more to add.")]),
  ]);
  const aloneAdmission = await alone.client.send({
    initialData: { binding: alone.target.binding },
    message: { kind: "user", body: contextualBody("Cases wait in a queue.") },
  });
  await settle(
    "alone-read",
    () => ({
      output: { title: "Net", definition: net([]) },
      metadata: { documentRevision: { before: "revision-1" } },
    }),
    alone.target,
  );
  await settle(
    "alone-add-queue",
    () => ({
      output: { title: "Added place Queue", applied: true },
      metadata: {
        documentRevision: { before: "revision-1", after: "revision-2" },
        readBack: net([queue]),
      },
    }),
    alone.target,
  );
  await alone.client.wait(aloneAdmission);
  const aloneHistory = await alone.client.history();
  const aloneFacts = {
    modelCalls: aloneRequests.length,
    signalTags: signalTagsOf(aloneHistory.messages),
    keptBySignalRequest: aloneRequests.map(({ system }) =>
      keepsSubmissionContext(system),
    ),
    settlements: aloneHistory.settlements.map(({ outcome }) => outcome),
  };
  process.stdout.write(
    `UNEXPLAINED_ALONE_FACTS ${JSON.stringify(aloneFacts)}\n`,
  );
  assert.deepEqual(
    aloneFacts.signalTags,
    [brunchSignals.unexplainedChanges],
    "Only the end-of-turn signal speaks in a turn that committed.",
  );
  assert.equal(
    aloneFacts.modelCalls,
    6,
    "One continuation with a tool step, then the end.",
  );
  assert(
    aloneRequests[4]?.context.includes(brunchSignals.unexplainedChanges),
    "The continuation reads the signal.",
  );
  assert.deepEqual(
    aloneFacts.keptBySignalRequest,
    [true, true, true, true, true, true],
    "Every request, the continuation's included, reads the allowance and the selection.",
  );
  assert.deepEqual(aloneFacts.settlements, ["completed"]);

  // Both checks in one finish: the turn changed the net and committed
  // nothing. Flue runs both hooks in that finish, in declaration order, and
  // continues once with both signals. A place added in that continuation
  // brings the end-of-turn signal alone in the next finish, since the commit
  // check does not repeat itself; that continuation takes a tool step, and a
  // stop with nothing new ends the turn.
  const paired = contextualConversation("paired");
  const pairedRequests = recordingRequests([
    () => readNet("paired-read"),
    () => addPlaceCall("queue", "Queue", "paired-add-queue"),
    () => fauxAssistantMessage([fauxText("I added a Queue place.")]),
    () => addPlaceCall("desk", "Desk", "paired-add-desk"),
    () => fauxAssistantMessage([fauxText("I added a Desk place too.")]),
    () => pingCall("paired-ping"),
    () => fauxAssistantMessage([fauxText("Nothing more to add.")]),
  ]);
  const pairedAdmission = await paired.client.send({
    initialData: { binding: paired.target.binding },
    message: { kind: "user", body: contextualBody("Cases wait in a queue.") },
  });
  await settle(
    "paired-read",
    () => ({
      output: { title: "Net", definition: net([]) },
      metadata: { documentRevision: { before: "revision-1" } },
    }),
    paired.target,
  );
  await settle(
    "paired-add-queue",
    () => ({
      output: { title: "Added place Queue", applied: true },
      metadata: {
        documentRevision: { before: "revision-1", after: "revision-2" },
        readBack: net([queue]),
      },
    }),
    paired.target,
  );
  await settle(
    "paired-add-desk",
    () => ({
      output: { title: "Added place Desk", applied: true },
      metadata: {
        documentRevision: { before: "revision-2", after: "revision-3" },
        readBack: net([queue, desk]),
      },
    }),
    paired.target,
  );
  await paired.client.wait(pairedAdmission);
  const pairedHistory = await paired.client.history();
  const pairedFacts = {
    modelCalls: pairedRequests.length,
    signalTags: signalTagsOf(pairedHistory.messages),
    firstContinuationReadsBoth: [
      brunchSignals.unexplainedChanges,
      commitCheckSignalType,
    ].map((tag) => pairedRequests[3]?.context.includes(tag) === true),
    keptBySignalRequest: pairedRequests.map(({ system }) =>
      keepsSubmissionContext(system),
    ),
    settlements: pairedHistory.settlements.map(({ outcome }) => outcome),
  };
  process.stdout.write(
    `UNEXPLAINED_PAIRED_FACTS ${JSON.stringify(pairedFacts)}\n`,
  );
  assert.deepEqual(
    pairedFacts.signalTags,
    [
      brunchSignals.unexplainedChanges,
      commitCheckSignalType,
      brunchSignals.unexplainedChanges,
    ],
    "Both checks speak in the first finish, in declaration order; only the end-of-turn check speaks of the later change.",
  );
  assert.deepEqual(
    pairedFacts.firstContinuationReadsBoth,
    [true, true],
    "One continuation reads both signals.",
  );
  assert.equal(
    pairedFacts.modelCalls,
    7,
    "Each finish that appended continues once, and a stop with nothing new ends the turn.",
  );
  assert.deepEqual(
    pairedFacts.keptBySignalRequest,
    [true, true, true, true, true, true, true],
    "Every request, each continuation's included, reads the allowance and the selection.",
  );
  assert.deepEqual(pairedFacts.settlements, ["completed"]);

  // The HASH agent: HASH's page sends its session cookie, and the agent's own
  // Petrinaut tools read the net and add a place.
  const hashIdentity = {
    actorKey: `hash:${hashWebId}`,
    conversationId: `unexplained-hash-${crypto.randomUUID()}`,
  };
  const hashTarget: BrowserTarget = {
    url: `http://brunch.local${brunchRoutes.agents}/${brunchRoutes.hashAgent}/${flueConversationId(hashIdentity)}`,
    // The page names its conversation as the website does; the actor is the session's.
    headers: {
      ...agentOwnershipHeaders(hashIdentity),
      cookie: "ory_kratos_session=unexplained-session",
    },
    binding: { conversationId: hashIdentity.conversationId, documentId: "X" },
  };
  const hashClient = createFlueClient({
    url: hashTarget.url,
    headers: hashTarget.headers,
    fetch: routerFetch,
  });
  let hashSignalContext: string | undefined;
  faux.setResponses([
    () =>
      fauxAssistantMessage(
        [
          fauxToolCall(
            "petrinaut_get_net",
            { editor_id: hashProcessEditorId, detail: "structure" },
            { id: "hash-read" },
          ),
        ],
        { stopReason: "toolUse" },
      ),
    () =>
      fauxAssistantMessage(
        [
          fauxToolCall(
            "petrinaut_create_place",
            {
              editor_id: hashProcessEditorId,
              id: "queue",
              name: "Queue",
              colorId: null,
              dynamicsEnabled: false,
              x: 0,
              y: 0,
            },
            { id: "hash-add-queue" },
          ),
        ],
        { stopReason: "toolUse" },
      ),
    () => fauxAssistantMessage([fauxText("I added a Queue place.")]),
    (context) => {
      hashSignalContext = contextText(context);
      return fauxAssistantMessage([fauxText("Nothing more to add.")]);
    },
    () => fauxAssistantMessage([fauxText("An unscripted extra step.")]),
  ]);
  const beforeHash = faux.state.callCount;
  const hashAdmission = await hashClient.send({
    initialData: { binding: hashTarget.binding },
    message: { kind: "user", body: "Cases wait in a queue." },
  });
  await settle(
    "hash-read",
    () => ({
      output: { title: "Net", definition: net([]) },
      metadata: { documentRevision: { before: "revision-1" } },
    }),
    hashTarget,
  );
  await settle(
    "hash-add-queue",
    () => ({
      output: { title: "Added place Queue", applied: true },
      metadata: {
        documentRevision: { before: "revision-1", after: "revision-2" },
        readBack: net([queue]),
      },
    }),
    hashTarget,
  );
  await hashClient.wait(hashAdmission);
  const hashHistory = await hashClient.history();
  const hashSignals = hashHistory.messages.filter(
    (message) =>
      message.role === "system" &&
      message.signal?.tagName === brunchSignals.unexplainedChanges,
  );
  const hashFacts = {
    modelCalls: faux.state.callCount - beforeHash,
    signalCount: hashSignals.length,
    signalBody: hashSignals
      .flatMap((message) => message.parts)
      .map((part) => ("text" in part ? part.text : ""))
      .join(""),
    signalInModelRequest:
      hashSignalContext?.includes("no reflection names them") === true,
  };
  process.stdout.write(`UNEXPLAINED_HASH_FACTS ${JSON.stringify(hashFacts)}\n`);
  assert.equal(hashFacts.signalCount, 1, "The HASH agent appends one signal.");
  assert(hashFacts.signalBody.includes(queue.id), "It lists the Queue place.");
  assert(hashFacts.signalInModelRequest, "The next request carries it.");
  assert.equal(
    hashFacts.modelCalls,
    4,
    "A reply after the signal ends the turn; the check does not run again.",
  );

  // The HASH agent with the person's interview allowance: its signal's
  // continuation takes a tool step before the reply that ends the turn, and
  // every request still reads the allowance. It passes no selection.
  const hashAloneIdentity = {
    actorKey: `hash:${hashWebId}`,
    conversationId: `unexplained-hash-alone-${crypto.randomUUID()}`,
  };
  const hashAloneTarget: BrowserTarget = {
    url: `http://brunch.local${brunchRoutes.agents}/${brunchRoutes.hashAgent}/${flueConversationId(hashAloneIdentity)}`,
    headers: {
      ...agentOwnershipHeaders(hashAloneIdentity),
      cookie: "ory_kratos_session=unexplained-session",
    },
    binding: {
      conversationId: hashAloneIdentity.conversationId,
      documentId: "X",
    },
  };
  const hashAloneClient = createFlueClient({
    url: hashAloneTarget.url,
    headers: hashAloneTarget.headers,
    fetch: routerFetch,
  });
  const hashReadNet = (callId: string) =>
    fauxAssistantMessage(
      [
        fauxToolCall(
          "petrinaut_get_net",
          { editor_id: hashProcessEditorId, detail: "structure" },
          { id: callId },
        ),
      ],
      { stopReason: "toolUse" },
    );
  const hashAloneRequests = recordingRequests([
    () => hashReadNet("hash-alone-read"),
    () =>
      fauxAssistantMessage(
        [
          fauxToolCall(
            "petrinaut_create_place",
            {
              editor_id: hashProcessEditorId,
              id: "queue",
              name: "Queue",
              colorId: null,
              dynamicsEnabled: false,
              x: 0,
              y: 0,
            },
            { id: "hash-alone-add-queue" },
          ),
        ],
        { stopReason: "toolUse" },
      ),
    () => fauxAssistantMessage([fauxText("I added a Queue place.")]),
    () => hashReadNet("hash-alone-reread"),
    () => fauxAssistantMessage([fauxText("Nothing more to add.")]),
  ]);
  const hashAloneAdmission = await hashAloneClient.send({
    initialData: { binding: hashAloneTarget.binding },
    message: { kind: "user", body: contextualBody("Cases wait in a queue.") },
  });
  await settle(
    "hash-alone-read",
    () => ({
      output: { title: "Net", definition: net([]) },
      metadata: { documentRevision: { before: "revision-1" } },
    }),
    hashAloneTarget,
  );
  await settle(
    "hash-alone-add-queue",
    () => ({
      output: { title: "Added place Queue", applied: true },
      metadata: {
        documentRevision: { before: "revision-1", after: "revision-2" },
        readBack: net([queue]),
      },
    }),
    hashAloneTarget,
  );
  await settle(
    "hash-alone-reread",
    () => ({
      output: { title: "Net", definition: net([queue]) },
      metadata: { documentRevision: { before: "revision-2" } },
    }),
    hashAloneTarget,
  );
  await hashAloneClient.wait(hashAloneAdmission);
  const hashAloneHistory = await hashAloneClient.history();
  const hashAloneFacts = {
    modelCalls: hashAloneRequests.length,
    signalTags: signalTagsOf(hashAloneHistory.messages),
    allowanceByRequest: hashAloneRequests.map(
      ({ system }) =>
        system.includes(allowanceInstruction) &&
        system.includes("remaining: 4"),
    ),
    settlements: hashAloneHistory.settlements.map(({ outcome }) => outcome),
  };
  process.stdout.write(
    `UNEXPLAINED_HASH_ALONE_FACTS ${JSON.stringify(hashAloneFacts)}\n`,
  );
  assert.deepEqual(
    hashAloneFacts.signalTags,
    [brunchSignals.unexplainedChanges],
    "The HASH agent appends the end-of-turn signal once.",
  );
  assert.equal(
    hashAloneFacts.modelCalls,
    5,
    "One continuation with a tool step, then the end.",
  );
  assert(
    hashAloneRequests[3]?.context.includes(brunchSignals.unexplainedChanges),
    "The continuation reads the signal.",
  );
  assert.deepEqual(
    hashAloneFacts.allowanceByRequest,
    [true, true, true, true, true],
    "Every request, the continuation's included, reads the allowance.",
  );
  assert.deepEqual(hashAloneFacts.settlements, ["completed"]);
  process.stdout.write("UNEXPLAINED_PASS\n");
} finally {
  hashApi.close();
  await application.stop();
  rmSync(directory, { recursive: true, force: true });
}
