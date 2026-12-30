/** What becomes of the sends queued behind a run that fails for good, over HTTP and Postgres. */
import {
  fauxAssistantMessage,
  fauxToolCall,
} from "@earendil-works/pi-ai/providers/faux";
import { LiveDoc } from "@earendil-works/pi-durable";
import { expect, test } from "vitest";

import { versionLoadNote } from "@hashintel/brunch-agent";

import { currentPlacedVersionLoad } from "../../src/agent/hash-agent.ts";
import { maxUnsettledSends } from "../../src/server/submit.ts";
import {
  aliceIn,
  keyOf,
  observe,
  observedFrame,
  readStored,
  scriptedProvider,
  send,
  settledFrame,
  setUpHashAgentFixture,
  submissionCount,
  submit,
  testDatabase,
  withServer,
} from "./hash-agent-fixture.ts";
import { interceptPool } from "./postgres-test-database.ts";

import type { HashAgentServer } from "../../src/server/server.ts";

setUpHashAgentFixture();

const versionLoad = { id: "v1", decisionTime: "2026-01-01T00:00:00.000Z" };
const comment = {
  id: "n1",
  records: ["e1"],
  quote: "Intake",
  text: "Rename it behind",
};
const textBehind = send("text-behind");
const commentBehind = {
  clientDeliveryKey: "comment-behind",
  input: { comments: [comment], context: { versionLoad } },
};

const admit = async (
  server: HashAgentServer,
  conversationId: string,
  body: { readonly clientDeliveryKey: string; readonly input: unknown },
) => {
  const response = await submit(server, { ...aliceIn(conversationId), body });
  expect(response.status).toBe(200);
  return response.body;
};

/**
 * A provider and a pool whose first run waits at `held` until `fail()`, then fails for good in the way named; after
 * `recover()` every run is answered.
 */
const failingRun = (failure: "model-error" | "turn-limit" | "unread") => {
  const { pool, setAround } = interceptPool(testDatabase().runtimePool());
  const scripted = scriptedProvider();
  const held = Promise.withResolvers<void>();
  const failing = Promise.withResolvers<void>();
  let recovered = false;
  scripted.script(
    Array.from({ length: 10 }, () => async (ctx) => {
      scripted.requests.push(structuredClone(ctx.messages));
      if (recovered) {
        return fauxAssistantMessage("Answered.");
      }
      held.resolve();
      await failing.promise;
      return failure === "turn-limit"
        ? fauxAssistantMessage(
            [fauxToolCall("activate_skill", { name: "eliciting" })],
            { stopReason: "toolUse" },
          )
        : fauxAssistantMessage("", {
            stopReason: "error",
            errorMessage: "invalid request",
          });
    }),
  );
  if (failure === "unread") {
    // Only the agent's reads of a turn's context look for its send.
    setAround(async (sql, run) => {
      if (recovered || !sql.includes("AND is_send")) {
        return run();
      }
      held.resolve();
      await failing.promise;
      throw new Error("unread");
    });
  }
  return {
    pool,
    scripted,
    held: held.promise,
    fail: () => {
      failing.resolve();
    },
    recover: () => {
      recovered = true;
    },
  };
};

test.concurrent.each([
  { failure: "model-error", reason: "model_error" },
  { failure: "turn-limit", reason: "turn_limit" },
  { failure: "unread", reason: "model_error" },
] as const)(
  "sends queued behind a run that fails for good ($failure) are withdrawn with it, whole, and the next send is answered alone",
  async ({ failure, reason }) => {
    const id = `failed-${failure}`;
    const alice = aliceIn(id);
    const run = failingRun(failure);
    let budgetReads = 0;
    const options = {
      provider: run.scripted,
      pool: run.pool,
      maxTurns: 1,
      checkIdle: false,
      sendBudgetClock: () => {
        budgetReads += 1;
        return 0;
      },
    };

    const { failed, shown } = await withServer(async (server) => {
      try {
        const first = await admit(server, id, send("first"));
        await run.held;
        const watching = await observe(server, alice);
        expect((await admit(server, id, textBehind)).status).toBe("queued");
        expect((await admit(server, id, commentBehind)).status).toBe("queued");
        run.fail();
        // An unread context is retried for some 15 seconds before the run fails.
        await settledFrame(server, alice, 3, 1_200);
        await watching.frameWhen(
          ({ settlements }) => settlements.length === 3,
          0,
        );
        watching.leave();
        await watching.ended;
        return {
          failed: String(first.submissionId),
          // The first frame that shows the run failed.
          shown: watching.frames.find(
            ({ record }) => record.settlements.length > 0,
          )?.record,
        };
      } finally {
        run.fail();
      }
    }, options);

    const text = shown?.sendReceipts["text-behind"];
    const comments = shown?.sendReceipts["comment-behind"];
    expect([text?.status, comments?.status]).toEqual([
      "withdrawn",
      "withdrawn",
    ]);
    expect(shown?.state).toBe("idle");
    expect(shown?.settlements).toEqual(
      [comments?.submissionId, text?.submissionId, failed].map(
        (submissionId) => ({ submissionId, outcome: "failed" }),
      ),
    );
    expect(shown?.messages.slice(-2)).toMatchObject([
      {
        id: `send:${text?.submissionId}`,
        parts: [{ type: "text", text: textBehind.input.text, partial: false }],
      },
      {
        id: `send:${comments?.submissionId}`,
        parts: [{ type: "ledgerComments", comments: [comment] }],
      },
    ]);
    expect(
      await readStored(keyOf(id), async (snapshot, rootId) => ({
        reason: (await snapshot.doc(LiveDoc, rootId)).runFailure?.reason,
        placedLoad: await currentPlacedVersionLoad(snapshot, rootId),
      })),
    ).toEqual({ reason, placedLoad: undefined });

    // A server that has not opened the conversation shows the same.
    run.recover();
    const requestsBefore = run.scripted.requests.length;
    budgetReads = 0;
    await withServer(async (server) => {
      expect((await observedFrame(server, alice)).record).toEqual(shown);

      for (const [body, receipt] of [
        [textBehind, text],
        [commentBehind, comments],
      ] as const) {
        // oxlint-disable-next-line eslint/no-await-in-loop -- Sequential sends.
        expect(await admit(server, id, body)).toEqual({
          ...receipt,
          clientDeliveryKey: body.clientDeliveryKey,
          settlement: { outcome: "failed" },
        });
      }
      expect(budgetReads).toBe(0);
      expect(await submissionCount(keyOf(id))).toBe(3);
      expect((await observedFrame(server, alice)).record).toEqual(shown);

      await admit(server, id, {
        clientDeliveryKey: "next",
        input: { text: "Next text", context: { versionLoad } },
      });
      const { record } = await settledFrame(server, alice, 4);
      expect(record.settlements[0]).toEqual({
        submissionId: record.sendReceipts.next?.submissionId,
        outcome: "completed",
      });
    }, options);
    expect(budgetReads).toBe(1);
    // The one request since, with the note its own version load owes: the withdrawn comment's was never placed.
    expect(run.scripted.requests).toHaveLength(requestsBefore + 1);
    const answered = run.scripted.requests.at(-1);
    expect(answered?.at(-1)).toMatchObject({
      role: "user",
      content: `${versionLoadNote(versionLoad)}\n\nNext text`,
    });
    const sent = JSON.stringify(answered);
    expect(sent).not.toContain(textBehind.input.text);
    expect(sent).not.toContain(comment.text);
  },
);

test.concurrent("sends withdrawn behind a failed run leave room for as many new ones", async () => {
  const id = "failed-full";
  const run = failingRun("model-error");
  await withServer(
    async (server) => {
      try {
        await admit(server, id, send("first"));
        await run.held;
        for (let index = 1; index < maxUnsettledSends; index += 1) {
          // oxlint-disable-next-line eslint/no-await-in-loop -- Sequential sends.
          await admit(server, id, send(`behind-${index}`));
        }
        const ninth = () =>
          submit(server, { ...aliceIn(id), body: send("ninth") });
        expect((await ninth()).status).toBe(503);
        run.fail();
        const { record } = await settledFrame(
          server,
          aliceIn(id),
          maxUnsettledSends,
        );
        expect(
          new Set(record.settlements.map(({ outcome }) => outcome)),
        ).toEqual(new Set(["failed"]));
        run.recover();
        expect((await ninth()).body.status).toBe("placed");
        await settledFrame(server, aliceIn(id), maxUnsettledSends + 1);
      } finally {
        run.fail();
      }
    },
    { provider: run.scripted, pool: run.pool, checkIdle: false },
  );
});
