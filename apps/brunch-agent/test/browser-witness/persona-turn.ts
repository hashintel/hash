/**
 * Real-browser regression witness for the persona helper. Build the website
 * with either /agents/petrinaut or /agents/chat as VITE_BRUNCH_CHAT_ENDPOINT.
 * Uses the built app, local Chrome and synthetic OpenAI only; no paid calls.
 */
import assert from "node:assert/strict";

import {
  fauxAssistantMessage,
  fauxText,
  type JsonObject,
} from "@earendil-works/pi-ai";
import { expect } from "@playwright/test";

import { brunchTools } from "@hashintel/brunch-agent";
import { toPetrinautId, type SDCPN } from "@hashintel/petrinaut-core";

import {
  dockedQuestionsOf,
  submitPersonaBrowserTurn,
  type PersonaAllowedEdit,
} from "../../evals/persona/browser-turn.ts";
import {
  resolvePersonaIntent,
  type PersonaIntent,
} from "../../evals/persona/shared/docked-answers.ts";
import {
  isAppliedChange,
  netCalls,
} from "../../src/shared/conversation/net-changes.ts";
import { loadBuiltBrunchApplication } from "../load-built-application.ts";
import {
  installFauxOpenai,
  openaiCallId,
  openBrowserFixture,
  prepareWitnessProcess,
  toolCall,
} from "./browser-fixture.ts";

prepareWitnessProcess("persona-turn-witness");
const faux = installFauxOpenai();
const app = await loadBuiltBrunchApplication();
const fixture = await openBrowserFixture(app);

const documentId = toPetrinautId("persona-approval-net");
const net: SDCPN = {
  places: ["Victim", "Keeper"].map((name, index) => ({
    id: name.toLowerCase(),
    name,
    colorId: null,
    dynamicsEnabled: false,
    x: index * 200,
    y: 0,
  })),
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
};
const openNet = () =>
  fixture.openAssistant("/", {
    [documentId]: {
      id: documentId,
      revisionId: "initial-revision",
      title: "Persona approval witness",
      lastUpdated: "2020-01-01T00:00:00.000Z",
      sdcpn: net,
    },
  });

/** The actual configured route must admit both the opening and a later utterance. */
const personaAdmission = async () => {
  const page = await fixture.openAssistant();
  page.setDefaultTimeout(5_000);
  const answer = "Persona admission completed.";
  faux.setResponses([
    fauxAssistantMessage([fauxText(answer)]),
    fauxAssistantMessage([fauxText(answer)]),
  ]);
  const first = await submitPersonaBrowserTurn(page, "Say hello.");
  const next = await submitPersonaBrowserTurn(page, "Say hello again.", {
    session: first.session,
  });
  assert.equal(first.reply.text, answer);
  assert.equal(next.reply.text, answer);
  assert.equal(next.session.url, first.session.url);
  process.stdout.write(
    `Persona endpoint: ${new URL(first.session.url).pathname.split("/")[2]}\n`,
  );
  await page.context().close();
};

/**
 * A `say` resolved against the questions the conversation docked drives the
 * real dock: a pick clicks its option, the message is typed (even when it
 * reads like an option's label), and the panel composes the one message.
 */
const dockedAnswers = async () => {
  const page = await fixture.openAssistant();
  page.setDefaultTimeout(5_000);
  const offer = (id: string, questions: JsonObject[]) =>
    toolCall(brunchTools.offerAnswers, { questions }, id);
  faux.setResponses([
    offer("offer-three", [
      {
        kind: "choose",
        label: "Depth",
        text: "How much depth?",
        options: [
          { label: "Quick", value: "Quick: only what is essential." },
          { label: "Standard", value: "Standard: the main decision." },
        ],
      },
      { kind: "open", label: "Decision", text: "What are you deciding?" },
      { kind: "confirm", label: "Scope", text: "Is it the inbound lane?" },
    ]),
    fauxAssistantMessage([fauxText("Three things to check.")]),
    offer("offer-one", [
      {
        kind: "choose",
        label: "Shifts",
        text: "How many shifts?",
        options: [{ label: "One" }, { label: "Two" }],
      },
    ]),
    fauxAssistantMessage([fauxText("One more.")]),
    fauxAssistantMessage([fauxText("Thanks.")]),
  ]);
  /** One `say` as the launcher sends it: resolved once, against what is docked. */
  const say = async (
    previous: Awaited<ReturnType<typeof submitPersonaBrowserTurn>>,
    intent: PersonaIntent,
  ) => {
    const resolved = resolvePersonaIntent(
      dockedQuestionsOf(previous.snapshot),
      intent,
    );
    let sent: string | undefined;
    const result = await submitPersonaBrowserTurn(page, resolved.submission, {
      session: previous.session,
      signal: AbortSignal.timeout(30_000),
      onAdmission: async (_session, _receipt, text) => {
        sent = text;
      },
    });
    return { result, resolved, sent };
  };

  const opening = await submitPersonaBrowserTurn(page, "We run a desk.", {
    signal: AbortSignal.timeout(30_000),
  });
  assert.deepEqual(
    dockedQuestionsOf(opening.snapshot).map(({ label }) => label),
    ["Depth", "Decision", "Scope"],
  );
  const several = await say(opening, {
    kind: "say",
    message: "Quick",
    pick: ["yes", "Thorough"],
  });
  assert.deepEqual(several.resolved.unmatchedPicks, ["Thorough"]);
  assert.deepEqual(several.resolved.unanswered, ["Decision"]);
  assert.equal(
    several.sent,
    "1. Depth: Quick\n3. Scope: Yes\n\nNot answered yet: Decision.",
    "The message must be typed into the first question, never clicked as its option, and the pick must click Yes",
  );

  const one = await say(several.result, { kind: "say", pick: ["two"] });
  assert.equal(
    one.sent,
    "Two",
    "A pick must click the one docked question's option",
  );
  assert.equal(one.result.reply.text, "Thanks.");
  await page.context().close();
};

/** Moving the watcher must still allow and record the current turn's requested edit. */
const currentApproval = async () => {
  const page = await openNet();
  const allowed: PersonaAllowedEdit[] = [];
  let admitted = false;
  faux.setResponses([
    toolCall("getLatestNetDefinition", {}, "current-read"),
    toolCall(
      "removePlace",
      { placeId: "victim", targetComponentId: null },
      "current-remove",
    ),
    fauxAssistantMessage([fauxText("Current edit completed.")]),
  ]);
  const result = await submitPersonaBrowserTurn(
    page,
    "Read the net and remove Victim.",
    {
      signal: AbortSignal.timeout(30_000),
      onAdmission: async () => {
        admitted = true;
      },
      onAllowedEdit: async (edit) => {
        assert(
          admitted,
          "An approval must be recorded after its utterance is admitted",
        );
        allowed.push(edit);
      },
    },
  );
  assert.deepEqual(allowed, [
    { kind: "destructive-edit", items: ["Remove place — Victim"] },
  ]);
  const removal = netCalls(result.snapshot).find(
    ({ toolCallId }) => toolCallId === openaiCallId("current-remove"),
  );
  assert(removal && isAppliedChange(removal));
  const stored = await fixture.storedDocument<{ sdcpn: SDCPN }>(
    page,
    documentId,
  );
  assert.deepEqual(
    stored?.sdcpn.places.map(({ name }) => name),
    ["Keeper"],
  );
  await page.context().close();
};

/** A net the person laid out: the agent's auto layout asks first, and the turn ends once allowed. */
const layoutApproval = async () => {
  const page = await openNet();
  const allowed: PersonaAllowedEdit[] = [];
  const answer = "The layout ran.";
  faux.setResponses([
    toolCall("getLatestNetDefinition", {}, "layout-read"),
    toolCall("applyAutoLayout", { askUserFirst: true }, "layout-run"),
    fauxAssistantMessage([fauxText(answer)]),
  ]);
  const result = await submitPersonaBrowserTurn(page, "Tidy the net up.", {
    signal: AbortSignal.timeout(30_000),
    onAllowedEdit: async (edit) => {
      allowed.push(edit);
    },
  });
  assert.equal(result.reply.text, answer);
  assert.deepEqual(
    allowed.map(({ kind }) => kind),
    ["layout"],
  );
  assert.match(allowed[0]?.items.join("\n") ?? "", /^Run auto layout\?/u);
  const layout = result.snapshot.messages
    .flatMap(({ parts }) => parts)
    .find(
      (part) =>
        part.type === "dynamic-tool" &&
        part.toolCallId === openaiCallId("layout-run"),
    );
  assert(layout?.type === "dynamic-tool");
  assert.equal(layout.state, "output-available");
  assert.doesNotMatch(JSON.stringify(layout.output), /declined|stopped/u);
  await page.context().close();
};

/**
 * A lost stream hides neither an unanswered approval nor Stop, since the turn
 * still runs. Once the page follows again and Stop ends that turn, the
 * approval goes with it and cannot reach the next persona turn.
 */
const stoppedApprovalAfterDisconnect = async () => {
  const page = await openNet();
  const approval = page.getByRole("region", {
    name: "Approve destructive edits",
    exact: true,
  });
  const stop = page.getByRole("button", {
    name: "Stop AI response",
    exact: true,
  });
  const reconnecting = page.getByRole("status").filter({
    hasText: "Reconnecting. Showing the last messages received.",
  });
  /** The browser's next update stream request answered with `status`. */
  const updatesAnswered = (status: number) =>
    page.waitForResponse(
      (response) =>
        new URL(response.url()).searchParams.get("view") === "updates" &&
        response.status() === status,
      { timeout: 15_000 },
    );
  faux.setResponses([
    toolCall("getLatestNetDefinition", {}, "stale-read"),
    toolCall(
      "removePlace",
      { placeId: "victim", targetComponentId: null },
      "stale-remove",
    ),
  ]);
  // A normal composer turn leaves the approval unanswered. No fabricated panel.
  const delivery = await fixture.send(page, "Read the net and remove Victim.");
  await approval.waitFor({ state: "visible", timeout: 15_000 });
  const { client } = await fixture.conversationOf(page, delivery);
  const recordedOutcomes = async () =>
    (await client.history()).settlements.map(({ outcome }) => outcome);

  const refused = updatesAnswered(410);
  fixture.cutStreams(10);
  await refused;
  await reconnecting.waitFor({ state: "visible", timeout: 5_000 });
  assert(await stop.isVisible(), "A lost stream must not hide Stop");
  assert(
    await approval.isVisible(),
    "A lost stream must not hide the pending approval",
  );
  assert.deepEqual(
    await recordedOutcomes(),
    [],
    "The first turn must still be running",
  );
  const followed = updatesAnswered(200);
  fixture.restoreStreams();
  await followed;

  await reconnecting.waitFor({ state: "hidden", timeout: 5_000 });
  assert(await approval.isVisible(), "Only Stop may end the pending approval");

  await stop.click();
  await expect.poll(recordedOutcomes, { timeout: 15_000 }).toEqual(["aborted"]);
  await approval.waitFor({ state: "hidden", timeout: 5_000 });
  await stop.waitFor({ state: "hidden", timeout: 5_000 });

  const answer = "No old edit approved.";
  faux.setResponses([fauxAssistantMessage([fauxText(answer)])]);
  const allowed: PersonaAllowedEdit[] = [];
  const result = await submitPersonaBrowserTurn(
    page,
    "Do not remove Victim; just reply.",
    {
      signal: AbortSignal.timeout(75_000),
      onAllowedEdit: async (edit) => {
        allowed.push(edit);
      },
    },
  );
  assert.equal(result.reply.text, answer);
  assert.deepEqual(
    allowed,
    [],
    "Do not attribute an old approval to the new utterance",
  );
  const stored = await fixture.storedDocument<{ sdcpn: SDCPN }>(
    page,
    documentId,
  );
  assert.deepEqual(
    stored?.sdcpn.places.map(({ name }) => name),
    ["Victim", "Keeper"],
  );
  assert(
    !netCalls(result.snapshot).some(
      (call) =>
        call.toolCallId === openaiCallId("stale-remove") &&
        isAppliedChange(call),
    ),
  );
  await page.context().close();
};

try {
  for (const witness of [
    personaAdmission,
    dockedAnswers,
    currentApproval,
    layoutApproval,
    stoppedApprovalAfterDisconnect,
  ]) {
    // oxlint-disable-next-line eslint/no-await-in-loop -- Cases share the scripted provider queue.
    await witness();
    process.stdout.write(`PASS ${witness.name}\n`);
  }
  assert.deepEqual(fixture.errors, []);
  assert.deepEqual(fixture.blocked, []);
  process.stdout.write("PERSONA_BROWSER_WITNESS_PASS\n");
} finally {
  try {
    await fixture.close();
  } finally {
    await app.stop();
  }
}
