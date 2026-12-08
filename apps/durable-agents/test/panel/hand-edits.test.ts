/**
 * The Brunch panel's hand-edit reporter (`@hashintel/brunch-agent/client`)
 * against the durable agents server, in-process over SQLite: a hand edit
 * reaches the model as a stored note, once, never while a Brunch call runs,
 * and a refused report stops the reporting.
 *
 * The server is built with `createDurableAgentsServer`, with the browser-call
 * routes mounted beside it and a new conversation bound to its chat's
 * binding, as `startDurableAgentsServer` does; HASH's entry is left out, so
 * the conversation and web headers arrive unchecked.
 */
import { setTimeout as sleep } from "node:timers/promises";

import { expect, test, vi } from "vitest";

import { brunchRoutes, canonicalContent } from "@hashintel/brunch-agent";
import {
  createHandEditReporter,
  type HandEditRefusal,
  readShownRevision,
} from "@hashintel/brunch-agent/client";

import { browserToolName } from "../../src/browser-call/browser-call";
import { revisionOf } from "../document-revision";
import { calls } from "../platform/support";
import { fauxAssistantMessage } from "../scripted-model";
import { drain, openPanelTransport, type PanelMessage } from "./panel-chat";
import {
  answerAsBrowser,
  binding,
  conversationId,
  openPanelServer,
} from "./panel-server";

import type { FauxResponseStep } from "@earendil-works/pi-ai/providers/faux";
import type { UIMessage } from "ai";

const idleMs = 10;

/** The bound document as a list of revisions the user moves through by hand. */
const handEditedDocument = () => {
  let revision = revisionOf("revision-1");
  const listeners = new Set<() => void>();
  return {
    document: {
      revision: () => revision,
      subscribe: (listener: () => void) => {
        listeners.add(listener);
        return () => {
          listeners.delete(listener);
        };
      },
    },
    edit: (next: string) => {
      revision = next;
      for (const listener of listeners) listener();
    },
  };
};

/**
 * The server, whose model answers `responses` and may call `setNetTitle` in
 * the browser; and the panel's connection to it, recording every request.
 */
const openPanel = async (responses: FauxResponseStep[]) => {
  /** Loses the next answer to a hand-edit report after the server has handled it. */
  let loseNextReportAnswer = false;
  const panel = await openPanelServer(responses, {
    intercept: (url, _init, forward) => {
      if (!url.endsWith(`/${brunchRoutes.handEdits}`) || !loseNextReportAnswer)
        return undefined;
      loseNextReportAnswer = false;
      return forward().then(() => {
        throw new TypeError("Failed to fetch");
      });
    },
  });
  const { transport } = openPanelTransport(panel.conversation);
  let sentMessages = 0;
  /** Send the user's next message and read its turn to the end. */
  const chat = async (text: string) => {
    sentMessages += 1;
    const message = {
      id: `message-${sentMessages}`,
      role: "user",
      parts: [{ type: "text", text }],
    } as PanelMessage;
    return drain(
      await transport.sendMessages({
        trigger: "submit-message",
        chatId: conversationId,
        messageId: undefined,
        messages: [message],
        abortSignal: undefined,
      }),
    );
  };
  const reports = () =>
    panel.requests.filter(({ url }) => url === panel.endpoints.handEdits);
  const history = async () =>
    (await (await panel.fetch(panel.endpoints.messages)).json()) as UIMessage[];
  return {
    ...panel,
    chat,
    reports,
    history,
    loseNextReportAnswer: () => {
      loseNextReportAnswer = true;
    },
  };
};

/** The model's answer, keeping the transcript it was sent. */
const answerSeeing =
  (transcripts: string[], text: string): FauxResponseStep =>
  (transcript) => {
    transcripts.push(JSON.stringify(transcript.messages));
    return fauxAssistantMessage(text);
  };

/** History's hand-edit notes: their IDs and the revisions they name. */
const notesOf = (messages: readonly UIMessage[]) =>
  messages.flatMap(({ id, parts }) =>
    parts.flatMap((part) =>
      part.type === "data-brunch-hand-edit"
        ? [{ id, revision: (part.data as { revision: string }).revision }]
        : [],
    ),
  );

test("an edit between turns reaches the next turn as a note in history", async () => {
  const transcripts: string[] = [];
  const panel = await openPanel([
    fauxAssistantMessage("A queue it is."),
    answerSeeing(transcripts, "I see your change."),
  ]);
  await panel.chat("Model a queue.");
  const net = handEditedDocument();
  const reporter = createHandEditReporter({
    conversation: panel.conversation,
    binding,
    document: net.document,
    idleMs,
  });
  const stop = reporter.start();

  net.edit(revisionOf("revision-2"));
  await vi.waitFor(() =>
    expect(panel.reports().map(({ status }) => status)).toEqual([200]),
  );
  await panel.chat("What changed?");
  stop();

  expect(transcripts[0]).toContain(
    `<hand-edit revision=\\"${revisionOf("revision-2")}\\">`,
  );
  const messages = await panel.history();
  const [report] = panel.reports();
  const episode = (report?.body as { episode?: string } | undefined)?.episode;
  expect(notesOf(messages)).toEqual([
    { id: `brunch.hand-edit:${episode}:0`, revision: revisionOf("revision-2") },
  ]);
  expect(messages.map(({ role }) => role)).toEqual([
    "user",
    "assistant",
    "user",
    "user",
    "assistant",
  ]);
});

test("a report sent again after its answer was lost leaves one note", async () => {
  const panel = await openPanel([fauxAssistantMessage("A queue it is.")]);
  await panel.chat("Model a queue.");
  const net = handEditedDocument();
  const reporter = createHandEditReporter({
    conversation: panel.conversation,
    binding,
    document: net.document,
    idleMs,
  });
  const stop = reporter.start();
  const reported = reporter.reportAround({
    claim: async (_call: { toolName: string; signal: AbortSignal }) =>
      undefined,
    run: async () => {},
  });

  panel.loseNextReportAnswer();
  net.edit(revisionOf("revision-2"));
  await vi.waitFor(() => expect(panel.reports()).toHaveLength(1));
  await reported.claim({
    toolName: browserToolName,
    signal: new AbortController().signal,
  });
  stop();

  const [lost, resent] = panel.reports();
  expect(resent?.body).toEqual(lost?.body);
  expect(resent?.status).toBe(200);
  expect(notesOf(await panel.history())).toHaveLength(1);
});

test("no report is sent while a Brunch call runs; the edit made during it is reported as it ends", async () => {
  const panel = await openPanel([
    calls([browserToolName, "browser-1", { title: "Queue" }]),
    fauxAssistantMessage("Titled."),
  ]);
  const net = handEditedDocument();
  const reporter = createHandEditReporter({
    conversation: panel.conversation,
    binding,
    document: net.document,
    idleMs,
  });
  const stop = reporter.start();
  let release = () => {};
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  let reportsWhileRunning: number | undefined;
  // The panel's browser calls, answering through the server's own claim
  // once the user has approved the call.
  const reported = reporter.reportAround({
    run: async (_call, execute) => {
      await released;
      const output = (await execute({})) as Parameters<
        typeof answerAsBrowser
      >[2];
      await answerAsBrowser(panel, "browser-1", output, {
        onClaimed: () => {
          reportsWhileRunning = panel.reports().length;
        },
      });
    },
  });

  const turn = panel.chat("Name the net Queue.");
  const ran = reported.run(
    { toolName: browserToolName, signal: new AbortController().signal },
    async () => ({ ok: true, title: "Queue" }),
  );
  await sleep(idleMs);
  net.edit(revisionOf("revision-2"));
  await sleep(idleMs * 5);
  release();
  await ran;
  await turn;
  await vi.waitFor(() =>
    expect(panel.reports().map(({ status }) => status)).toEqual([200]),
  );
  stop();

  expect(reportsWhileRunning).toBe(0);
  expect(panel.reports()[0]?.body).toMatchObject({
    revision: revisionOf("revision-2"),
  });
  await vi.waitFor(async () =>
    expect(notesOf(await panel.history())).toEqual([
      expect.objectContaining({ revision: revisionOf("revision-2") }),
    ]),
  );
});

/** A `setNetTitle` call that moved the net from `revision-1` to `revision-2`. */
const titleCall = calls([browserToolName, "browser-1", { title: "Queue" }]);
const titledQueue = async (panel: Awaited<ReturnType<typeof openPanel>>) => {
  const turn = panel.chat("Name the net Queue.");
  await answerAsBrowser(
    panel,
    "browser-1",
    { ok: true, title: "Queue" },
    {
      metadata: {
        documentRevision: {
          before: revisionOf("revision-1"),
          after: revisionOf("revision-2"),
        },
        readBack: { places: [], transitions: [], arcs: [] },
      },
    },
  );
  await turn;
};

test("a panel opened after an edit no panel saw reports it at once, against the net the model was last shown", async () => {
  const transcripts: string[] = [];
  const panel = await openPanel([
    titleCall,
    fauxAssistantMessage("Titled."),
    answerSeeing(transcripts, "I see your change."),
  ]);
  await titledQueue(panel);
  const net = handEditedDocument();
  net.edit(revisionOf("revision-3"));

  const reporter = createHandEditReporter({
    conversation: panel.conversation,
    binding,
    document: net.document,
    idleMs,
    readShown: (signal) => readShownRevision(panel.conversation, signal),
  });
  const stop = reporter.start();
  await vi.waitFor(() =>
    expect(panel.reports().map(({ status }) => status)).toEqual([200]),
  );
  await panel.chat("What changed?");
  stop();

  expect(panel.reports()[0]?.body).toMatchObject({
    revision: revisionOf("revision-3"),
  });
  expect(transcripts[0]).toContain(
    `<hand-edit revision=\\"${revisionOf("revision-3")}\\">`,
  );
});

test("a panel opened on the net the model was last shown reports nothing", async () => {
  const panel = await openPanel([titleCall, fauxAssistantMessage("Titled.")]);
  await titledQueue(panel);
  const net = handEditedDocument();
  net.edit(revisionOf("revision-2"));

  const reporter = createHandEditReporter({
    conversation: panel.conversation,
    binding,
    document: net.document,
    idleMs,
    readShown: (signal) => readShownRevision(panel.conversation, signal),
  });
  const stop = reporter.start();
  await vi.waitFor(() =>
    expect(
      panel.requests.filter(({ url }) => url === panel.endpoints.browserCalls),
    ).toEqual([expect.objectContaining({ status: 200 })]),
  );
  await sleep(idleMs * 5);
  stop();

  expect(panel.reports()).toEqual([]);
});

test("a report against another document's binding is refused, and the panel stops reporting", async () => {
  const panel = await openPanel([fauxAssistantMessage("A queue it is.")]);
  await panel.chat("Model a queue.");
  const net = handEditedDocument();
  const refusals: HandEditRefusal[] = [];
  const otherBinding = {
    ...binding,
    documentId: "net-2",
    incarnationId: "net-2",
  };
  const reporter = createHandEditReporter({
    conversation: panel.conversation,
    binding: otherBinding,
    document: net.document,
    idleMs,
    onRefused: (refusal) => refusals.push(refusal),
  });
  const stop = reporter.start();

  net.edit(revisionOf("revision-2"));
  await vi.waitFor(() => expect(refusals).toHaveLength(1));
  net.edit(revisionOf("revision-3"));
  await sleep(idleMs * 5);
  stop();

  expect(refusals[0]?.status).toBe(409);
  expect(
    panel.reports().map(({ status, body }) => ({
      status,
      binding: (body as { binding?: string } | undefined)?.binding,
    })),
  ).toEqual([
    {
      status: 409,
      binding: canonicalContent(otherBinding),
    },
  ]);
  expect(notesOf(await panel.history())).toEqual([]);
});

test("a report before the conversation exists is dropped, and the first chat opens it without a note", async () => {
  const panel = await openPanel([fauxAssistantMessage("A queue it is.")]);
  const net = handEditedDocument();
  const reporter = createHandEditReporter({
    conversation: panel.conversation,
    binding,
    document: net.document,
    idleMs,
  });
  const stop = reporter.start();

  net.edit(revisionOf("revision-2"));
  await vi.waitFor(() =>
    expect(panel.reports().map(({ status }) => status)).toEqual([404]),
  );
  await panel.chat("Model a queue.");
  await sleep(idleMs * 5);
  stop();

  expect(panel.reports()).toHaveLength(1);
  expect(notesOf(await panel.history())).toEqual([]);
});
