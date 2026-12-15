/**
 * The end-of-turn commit check through the real built Flue mount with a local
 * scripted model; no provider calls. Spawned by `commit-check.test.ts` once
 * for each setting of `BRUNCH_COMMIT_CHECK`, since the built application reads
 * the switch when it loads. The check is on unless the variable is `false`.
 * `COMMIT_CHECK_CAPTURE_HINT=parse` turns the capture hint on, parsed only;
 * otherwise it is off. No run asks TypeSafe.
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
  ledgerCommentsMessage,
  offerIn,
  petrinautContextualUserMessageBody,
  petrinautSubmissionContext,
  petrinautUserMessageText,
} from "@hashintel/brunch-agent";
import { createFlueAiSdkAdapter } from "@local/flue-aisdk-transport";
import { installFauxProvider } from "@local/pi-faux-providers/install-faux-provider";

import { captureHintSignalType } from "../../src/agents/petrinaut/capture/capture-hint.ts";
import {
  commitCheckSignal,
  commitCheckSignalType,
} from "../../src/agents/petrinaut/commit-check.ts";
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
const hintOn = process.env.COMMIT_CHECK_CAPTURE_HINT === "parse";
process.env.BRUNCH_CAPTURE_HINT = hintOn ? "parse" : "off";
delete process.env.TYPESAFE_API_KEY;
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
const messageWith = ({
  remaining,
  selected,
  userText = personText,
}: {
  readonly remaining: number;
  readonly selected?: string;
  readonly userText?: string;
}) =>
  petrinautContextualUserMessageBody({
    userText,
    diagnosticsContext: "",
    submissionContext: petrinautSubmissionContext({
      interviewBudget: {
        level: "standard",
        questionCap: 6,
        asked: 6 - remaining,
        remaining,
      },
      ...(selected === undefined
        ? {}
        : { selection: [{ type: "place", id: selected }] }),
    }),
  });
const message = messageWith({ remaining: 4 });

/** What one model request of the turn was sent. */
type ModelRequest = {
  readonly lastText: string;
  readonly allowance: boolean;
  readonly system: string;
  readonly instructionsChanged: boolean;
};

/** Flue's marker in the model's context when the system prompt changed. */
const instructionsChangedText = "System instructions updated.";

const lastUserText = (context: TranscriptContext): string => {
  const last = context.messages.at(-1);
  if (last?.role !== "user") return "";
  return typeof last.content === "string"
    ? last.content
    : last.content
        .flatMap((part) => (part.type === "text" ? [part.text] : []))
        .join("");
};

type Delivered = Parameters<Client["send"]>[0]["message"];

/**
 * Sends a message, the person's by default, and answers the turn's model
 * requests in order.
 */
const turn = async (
  client: Client,
  responses: AssistantMessage[],
  delivered: Delivered = { kind: "user", body: message },
) => {
  const requests: ModelRequest[] = [];
  faux.setResponses([
    ...responses.map((response): FauxResponseStep => (context) => {
      const system = getCurrentSystemPrompt(context.messages);
      requests.push({
        lastText: lastUserText(context),
        allowance: system.includes(allowanceInstruction),
        system,
        instructionsChanged: JSON.stringify(context.messages).includes(
          instructionsChangedText,
        ),
      });
      return response;
    }),
    fauxAssistantMessage([fauxText("An unscripted extra step.")]),
  ]);
  await client.wait(await client.send({ message: delivered }));
  const history = await client.history();
  return {
    requests,
    history,
    signals: history.messages.filter(
      (each) => each.signal?.tagName === commitCheckSignalType,
    ),
  };
};

const joinedText = "Quarantine lasts a week.";

/**
 * A message's role, or the commit check's or capture hint's signal by name,
 * and whether it was recorded during a model turn.
 */
const placement = ({
  role,
  turnId,
  signal,
}: Awaited<ReturnType<Client["history"]>>["messages"][number]) => {
  const kind =
    signal?.tagName === commitCheckSignalType
      ? "commit check"
      : signal?.tagName === captureHintSignalType
        ? "capture hint"
        : role;
  return turnId === undefined ? kind : `${kind} in a turn`;
};

/** A placement that history holds only with the capture hint on. */
const hinted = (entry: string) => (hintOn ? [entry] : []);

/**
 * Sends the person's message and, while the model's request at `heldRequest`
 * (the first by default) is still running, a second one, which joins the
 * running response at that request's turn boundary. Returns each request's
 * transcript and the history.
 */
const joinedTurn = async (
  client: Client,
  responses: AssistantMessage[],
  { heldRequest = 0 }: { readonly heldRequest?: number } = {},
) => {
  const transcripts: string[] = [];
  const { promise: running, resolve: markRunning } =
    Promise.withResolvers<void>();
  const { promise: joined, resolve: release } = Promise.withResolvers<void>();
  faux.setResponses([
    ...responses.map((response, index): FauxResponseStep => async (context) => {
      transcripts.push(JSON.stringify(context.messages));
      if (index === heldRequest) {
        markRunning();
        await joined;
      }
      return response;
    }),
    fauxAssistantMessage([fauxText("An unscripted extra step.")]),
  ]);
  const host = await client.send({ message: { kind: "user", body: message } });
  await running;
  const guest = await client.send({
    message: {
      kind: "user",
      body: messageWith({ remaining: 3, userText: joinedText }),
    },
  });
  release();
  await Promise.all([client.wait(host), client.wait(guest)]);
  const history = await client.history();
  return {
    transcripts,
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

    // A continuation that takes a tool step before it commits: every request
    // after the signal is rendered with the opening message's allowance and
    // selection, so the instructions do not change within the turn.
    const selected = "place-flowbind";
    const stepped = clientFor("stepped");
    const steppedTurn = await turn(
      stepped,
      [
        fauxAssistantMessage([reply]),
        fauxAssistantMessage(
          [fauxToolCall(brunchTools.ping, {}, { id: "ping-after-check" })],
          { stopReason: "toolUse" },
        ),
        fauxAssistantMessage([commit("commit-after-step")], {
          stopReason: "toolUse",
        }),
      ],
      { kind: "user", body: messageWith({ remaining: 4, selected }) },
    );
    assert.equal(steppedTurn.signals.length, 1, "One signal in the turn.");
    assert.equal(
      steppedTurn.history.messages.filter(
        (each) => each.signal?.tagName === captureHintSignalType,
      ).length,
      hintOn ? 1 : 0,
      "The capture hint precedes the check only when it is on.",
    );
    assert.equal(steppedTurn.requests.length, 3);
    const [openingRequest, ...afterSignal] = steppedTurn.requests;
    assert.ok(openingRequest);
    assert.ok(
      openingRequest.system.includes(selected),
      "The opening has the selection.",
    );
    assert.ok(
      openingRequest.system.includes("remaining: 4"),
      "The opening has the remaining-question cap.",
    );
    afterSignal.forEach((request, index) =>
      assert.equal(
        request.system,
        openingRequest.system,
        `Request ${index + 1} after the signal keeps the opening's instructions.`,
      ),
    );
    assert.deepEqual(
      steppedTurn.requests.map((request) => request.instructionsChanged),
      [false, false, false],
      "No request of the turn reads an instructions-changed marker.",
    );

    // The person's next message brings its own context.
    const next = await turn(
      stepped,
      [
        fauxAssistantMessage([reply, commit("commit-next")], {
          stopReason: "toolUse",
        }),
      ],
      { kind: "user", body: messageWith({ remaining: 3 }) },
    );
    const [nextRequest] = next.requests;
    assert.ok(nextRequest);
    assert.ok(nextRequest.system.includes("remaining: 3"));
    assert.ok(
      !nextRequest.system.includes(selected),
      "The next message selects nothing.",
    );

    // A turn of Ledger comments carries no allowance or selection.
    const commented = await turn(
      stepped,
      [fauxAssistantMessage([fauxText("Noted.")])],
      ledgerCommentsMessage([
        {
          id: "n1",
          records: ["e1"],
          quote: "Flowbind",
          text: "Check this.",
        },
      ]),
    );
    const [commentRequest] = commented.requests;
    assert.ok(commentRequest);
    assert.ok(!commentRequest.allowance, "No allowance for Ledger comments.");
    assert.ok(!commentRequest.system.includes(selected));

    // A message sent while a response runs joins it. History holds the
    // response's one assistant message before the joined message, so the
    // check judges the whole response.
    const joinedCommitted = await joinedTurn(clientFor("joined-committed"), [
      fauxAssistantMessage([reply, commit("commit-host")], {
        stopReason: "toolUse",
      }),
      fauxAssistantMessage([fauxText("A week."), commit("commit-joined")], {
        stopReason: "toolUse",
      }),
    ]);
    assert.ok(
      joinedCommitted.transcripts[1]?.includes(joinedText),
      "The request after the first commit reads the joined message.",
    );
    assert.deepEqual(
      joinedCommitted.history.messages.flatMap(({ role }) =>
        role === "system" ? [] : [role],
      ),
      ["user", "assistant", "user"],
      "History places the joined message after the response's reply.",
    );
    assert.equal(
      joinedCommitted.signals.length,
      0,
      "A response that committed after the joined message has no signal.",
    );
    assert.equal(joinedCommitted.transcripts.length, 2);

    // Known limit: a commit made before the message joined also counts for
    // it, so the joined message's own content is not checked.
    const joinedAfterCommit = await joinedTurn(
      clientFor("joined-after-commit"),
      [
        fauxAssistantMessage([reply, commit("commit-before-join")], {
          stopReason: "toolUse",
        }),
        fauxAssistantMessage([fauxText("A week.")]),
      ],
    );
    assert.equal(joinedAfterCommit.signals.length, 0);
    assert.equal(joinedAfterCommit.transcripts.length, 2);

    const joinedUncommitted = await joinedTurn(
      clientFor("joined-uncommitted"),
      [
        fauxAssistantMessage([reply]),
        fauxAssistantMessage([fauxText("A week.")]),
        fauxAssistantMessage([commit("commit-after-joined-check")], {
          stopReason: "toolUse",
        }),
      ],
    );
    assert.equal(
      joinedUncommitted.signals.length,
      1,
      "A response that recorded nothing is checked once.",
    );
    assert.ok(
      joinedUncommitted.transcripts[1]?.includes(joinedText) &&
        joinedUncommitted.transcripts[2]?.includes(`<${commitCheckSignalType}`),
    );

    // A message that joins the continuation the signal started is recorded
    // after the signal, which was recorded outside a turn like the delivery
    // that started the response. The check still speaks once in the response,
    // and not after a commit recorded in it.
    const joinedAfterSignal = async (
      conversation: string,
      continuation: AssistantMessage,
      answer: AssistantMessage,
    ) => {
      const result = await joinedTurn(
        clientFor(conversation),
        [fauxAssistantMessage([reply]), continuation, answer],
        { heldRequest: 1 },
      );
      assert.equal(result.signals.length, 1, `${conversation}: one signal.`);
      assert.deepEqual(
        result.history.messages.map(placement),
        [
          "user",
          ...hinted("capture hint"),
          "assistant in a turn",
          "commit check",
          "user in a turn",
          "system in a turn",
          ...hinted("capture hint in a turn"),
        ],
        `${conversation}: the signal comes before the joined message, recorded outside a turn, and only the instructions notice and the capture hint follow it.`,
      );
      assert.equal(result.transcripts.length, 3);
      assert.ok(
        result.transcripts[1]?.includes(`<${commitCheckSignalType}`) &&
          result.transcripts[2]?.includes(joinedText),
        `${conversation}: the continuation reads the signal, and the next request the joined message.`,
      );
    };
    await joinedAfterSignal(
      "signal-then-joined-answer-commits",
      fauxAssistantMessage([fauxText("Noted.")]),
      fauxAssistantMessage([fauxText("A week."), commit("commit-answer")], {
        stopReason: "toolUse",
      }),
    );
    await joinedAfterSignal(
      "signal-then-joined-nothing-commits",
      fauxAssistantMessage([fauxText("Noted.")]),
      fauxAssistantMessage([fauxText("A week.")]),
    );
    await joinedAfterSignal(
      "signal-then-joined-continuation-commits",
      fauxAssistantMessage([commit("commit-continuation")], {
        stopReason: "toolUse",
      }),
      fauxAssistantMessage([fauxText("A week.")]),
    );

    // Two responses in one conversation: the first one's commit does not
    // count for the second.
    const twoResponses = clientFor("two-responses");
    const firstResponse = await turn(twoResponses, [
      fauxAssistantMessage([reply, commit("commit-first-response")], {
        stopReason: "toolUse",
      }),
    ]);
    assert.equal(firstResponse.signals.length, 0);
    const secondResponse = await turn(
      twoResponses,
      [
        fauxAssistantMessage([fauxText("A week.")]),
        fauxAssistantMessage([commit("commit-second-response")], {
          stopReason: "toolUse",
        }),
      ],
      {
        kind: "user",
        body: messageWith({ remaining: 3, userText: joinedText }),
      },
    );
    assert.equal(
      secondResponse.signals.length,
      1,
      "The second response is checked.",
    );
    assert.deepEqual(
      secondResponse.history.messages.map(placement),
      [
        "user",
        ...hinted("capture hint"),
        "assistant in a turn",
        "user",
        "system",
        ...hinted("capture hint"),
        "assistant in a turn",
        "commit check",
      ],
      "Each response's delivery is recorded outside a turn; the instructions notice follows the second, and the signal ends it.",
    );
    assert.equal(secondResponse.requests.length, 2);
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

  if (checkOn) {
    // A reply that asks the one follow-up the instructions allow before
    // committing: the signal lets the continuation end without a commit.
    const followedUp = await turn(clientFor("followed-up"), [
      fauxAssistantMessage([reply, offer], { stopReason: "toolUse" }),
      fauxAssistantMessage([]),
      fauxAssistantMessage([]),
    ]);
    assert.deepEqual(
      followedUp.history.settlements.map(({ outcome }) => outcome),
      ["completed"],
      "The response settles.",
    );
    assert.equal(followedUp.signals.length, 1, "The check speaks once.");
    assert.equal(
      followedUp.requests.length,
      3,
      "The continuation ends the turn without another request.",
    );
    assert.ok(
      followedUp.requests[2]?.lastText.includes(commitCheckSignal.body),
      "The continuation is sent the signal's body verbatim.",
    );
    assert.deepEqual(foldCommits(followedUp.history).state.entities, []);
    assert.deepEqual(
      followedUp.history.messages
        .filter((each) => each.role === "assistant")
        .map(({ parts }) =>
          parts.flatMap((part) => (part.type === "text" ? [part.text] : [])),
        ),
      [[reply.text]],
      "The reply is not repeated.",
    );
  }

  process.stdout.write(
    `COMMIT_CHECK_${checkOn ? "ON" : "OFF"}${hintOn ? "_HINT" : ""}_PASS\n`,
  );
} finally {
  await application.stop();
  rmSync(directory, { recursive: true, force: true });
}
