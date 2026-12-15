import { setTimeout as sleep } from "node:timers/promises";

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import {
  type Conversation,
  createRegistry,
  defineExtension,
  defineTool,
  type EntryRecord,
  type Extension,
  type JsonObject,
  Harness,
  LiveDoc,
  MemoryStorage,
  type Submission,
  type SubmissionId,
} from "@earendil-works/pi-durable";
import { obj } from "@earendil-works/pi-schema";
import { Hono } from "hono";
import { describe, expect, test, vi } from "vitest";

import {
  type BrowserCallClaim,
  browserCallEndedWithoutResult,
  browserToolFacts,
  brunchRoutes,
  canonicalContent,
  hashPetrinautTools,
  hashProcessEditorId,
} from "@hashintel/brunch-agent";

import { revisionOf } from "../../test/document-revision";
import { drain, openMemoryServer } from "../../test/platform/server";
import {
  allEntries,
  call,
  holdTool,
  kindsOf,
  recordingModel,
  shapeOf,
} from "../../test/platform/support";
import {
  fauxAssistantMessage,
  fauxToolCall,
  scriptedModel,
} from "../../test/scripted-model";
import { createHostBinding } from "../agent/host-binding";
import {
  handEditEntryKind,
  renderHandEditNote,
  renderNetRead,
  visibleNetView,
  withNetViewMark,
} from "../net-state/visible-net-view";
import {
  bindBrowserDocument,
  browserCallExtension,
  BrowserCallsDoc,
  claimBrowserCall,
  finishBrowserCall,
} from "./browser-call";
import {
  type BrowserCallView,
  createBrowserCallRouter,
  maxIssueWaits,
  outcomeJsonBounds,
  type ResolveHarness,
} from "./browser-call-router";
import { maxUnreadHandEditReports } from "./hand-edit";
import { createHashBrowserToolsExtension } from "./hash-browser-tools";

import type { FauxResponseStep } from "@earendil-works/pi-ai/providers/faux";

const context = BACKGROUND_CONTEXT;
const routeConversationId = "conversation-1";
const toolCallId = "call-1";
const toolName = "petrinaut_create_place";
const getNet = { editor_id: hashProcessEditorId, detail: "outline" };
const modelInput = {
  editor_id: hashProcessEditorId,
  id: "place-dryer",
  name: "Dryer",
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
};
/** As the call is issued: the schema turns the model's name for the place into its ID. */
const input = hashPetrinautTools.petrinaut_create_place.inputSchema.parse(
  modelInput,
) as typeof modelInput;
const binding = canonicalContent({
  conversationId: routeConversationId,
  documentId: "net-1",
});
const answer = "Added the dryer.";

const readCallId = "read-1";

/**
 * A conversation bound to `binding` whose model reads the net, calls
 * `petrinaut_create_place`, then answers; the router mounted as the server would. Net
 * freshness admits the change against the read, which `answerRead` answers.
 * Unless `issued` is false, the read is answered and the change issued.
 */
const openConversation = async ({
  issueWaitMs = 50,
  issued = true,
  now = Date.now,
}: {
  readonly issueWaitMs?: number;
  readonly issued?: boolean;
  readonly now?: () => number;
} = {}) => {
  const { models, model } = scriptedModel([
    fauxAssistantMessage(
      fauxToolCall("petrinaut_get_net", getNet, { id: readCallId }),
      {
        stopReason: "toolUse",
      },
    ),
    fauxAssistantMessage(
      fauxToolCall(toolName, modelInput, { id: toolCallId }),
      {
        stopReason: "toolUse",
      },
    ),
    fauxAssistantMessage(answer),
  ]);
  const host = createHostBinding();
  const browserTools = createHashBrowserToolsExtension(host);
  const registry = createRegistry();
  registry.install(browserCallExtension);
  registry.install(browserTools);
  const harness = await Harness.open(
    new MemoryStorage(),
    { models, registry, now },
    context,
  );
  host.bind(harness);
  const root = await harness.root(context, {
    agent: { model, extensions: [browserTools] },
  });
  await harness.commit(
    (tx) =>
      bindBrowserDocument(tx, root.id, {
        conversationId: routeConversationId,
        documentId: "net-1",
      }),
    context,
  );
  const app = new Hono().route(
    `${brunchRoutes.agents}/${brunchRoutes.petrinautAgent}`,
    createBrowserCallRouter({
      resolveHarness: (conversationId) =>
        conversationId === routeConversationId ? harness : undefined,
      issueWaitMs,
      now,
    }),
  );
  const submission = await root.submit(
    { type: "input", content: "Add a dryer." },
    context,
  );
  /** The browser answers the read, with the revision it observed. */
  const answerRead = async () => {
    await vi.waitFor(async () => {
      const calls = (await harness.snapshot(BrowserCallsDoc, root.id, context))
        ?.calls;
      expect(calls?.[readCallId]?.status).toBe("pending");
    });
    const claim = await claimBrowserCall(
      harness,
      root.id,
      readCallId,
      context,
      now,
    );
    await finishBrowserCall(
      harness,
      {
        conversationId: root.id,
        toolCallId: readCallId,
        toolName: claim!.toolName,
        capability: claim!.capability,
        canonicalInput: claim!.input,
        output: { title: "Net" },
        metadata: readMetadata,
      },
      context,
      now,
    );
  };
  if (issued) {
    await answerRead();
    // The call is pending once its issue commit lands.
    await vi.waitFor(async () => {
      const calls = (await harness.snapshot(BrowserCallsDoc, root.id, context))
        ?.calls;
      expect(calls?.[toolCallId]).toBeDefined();
    });
  }
  return { harness, root, submission, app, answerRead };
};

const readMetadata = { documentRevision: { before: revisionOf("revision-1") } };

/** The browser's side, over HTTP. */
const browserOf = (app: Hono, callId = toolCallId) => {
  const url = `${brunchRoutes.agents}/${brunchRoutes.petrinautAgent}/${routeConversationId}/${brunchRoutes.browserCalls}/${callId}`;
  const post = (suffix: string, body: unknown) =>
    app.request(`${url}${suffix}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    });
  return {
    claim: (claimant: string, claimBinding = binding) =>
      post("", { claimant, binding: claimBinding }),
    start: (capability: string) => post("/start", { capability, binding }),
    lease: (capability: string) => post("/lease", { capability, binding }),
    result: (capability: string, output: unknown) =>
      post("/result", {
        capability,
        binding,
        toolName,
        canonicalInput: input,
        output,
        metadata: { verified: true },
      }),
    fail: (capability: string, disposition: "unstarted" | "stale" | "failed") =>
      post("/fail", {
        capability,
        binding,
        toolName,
        canonicalInput: input,
        disposition,
      }),
  };
};

const claimOf = async (response: Response) => {
  expect(response.status).toBe(200);
  return (await response.json()) as BrowserCallClaim;
};

const toolResultOf = async (conversation: Conversation) => {
  const entries: readonly EntryRecord[] = (
    await conversation.entries({ order: "ascending" }, 100, undefined, context)
  ).items;
  const result = entries
    .filter(({ kind }) => kind === "pi.tool-result")
    .map(({ model }) => model?.[0])
    .find(
      (message) =>
        message?.role === "toolResult" && message.toolCallId === toolCallId,
    );
  const reply = entries.findLast(({ kind }) => kind === "pi.assistant")
    ?.model?.[0];
  return { result, reply };
};

describe("browser-call router", () => {
  test("a canonical net mutation waits for the browser and completes over HTTP", async () => {
    expect(browserToolFacts(toolName).documentRevision).toBe("change");
    const { harness, root, submission, app } = await openConversation();
    const browser = browserOf(app);

    const claim = await claimOf(await browser.claim("tab-a"));
    expect(claim).toMatchObject({ toolName, input, binding });
    expect((await browser.start(claim.capability)).status).toBe(200);
    expect((await browser.lease(claim.capability)).status).toBe(200);
    const output = { applied: true, placeId: input.id };
    const posted = await browser.result(claim.capability, output);
    expect(posted.status).toBe(200);
    expect(await posted.json()).toEqual({ settled: true });

    const settled = await submission.wait(context);
    expect(settled.status).toBe("done");
    const { result, reply } = await toolResultOf(root);
    expect(result).toMatchObject({
      role: "toolResult",
      toolCallId,
      toolName,
      isError: false,
      content: [{ type: "text", text: JSON.stringify(output) }],
    });
    expect(reply).toMatchObject({ content: [{ type: "text", text: answer }] });
    await harness.close(context);
  });

  test("claims are idempotent per claimant, movable until start, and closed after it", async () => {
    const { harness, root, submission, app } = await openConversation();
    const browser = browserOf(app);

    // A lost response: the same tab claims again and gets the same capability.
    const first = await claimOf(await browser.claim("tab-a"));
    const resent = await claimOf(await browser.claim("tab-a"));
    expect(resent.capability).toBe(first.capability);

    // A reloaded tab re-claims before start; the old capability no longer holds.
    const reclaimed = await claimOf(await browser.claim("tab-b"));
    expect(reclaimed.capability).not.toBe(first.capability);
    expect((await browser.start(first.capability)).status).toBe(409);

    // The claim must prove the call's editor binding.
    const wrongBinding = await browser.claim(
      "tab-c",
      canonicalContent({
        conversationId: routeConversationId,
        documentId: "x",
      }),
    );
    expect(wrongBinding.status).toBe(403);

    expect((await browser.start(reclaimed.capability)).status).toBe(200);
    // Started: nobody claims it again, not even its holder.
    const late = await Promise.all(
      ["tab-a", "tab-b", "tab-c"].map(async (claimant) => {
        const response = await browser.claim(claimant);
        return {
          status: response.status,
          body: (await response.json()) as unknown,
        };
      }),
    );
    expect(late).toEqual(
      Array(3).fill({ status: 409, body: { error: "started" } }),
    );

    // A result with the wrong capability is refused, and the call keeps waiting.
    const forged = await browser.result(first.capability, { applied: true });
    expect(forged.status).toBe(409);
    const call = (await harness.snapshot(BrowserCallsDoc, root.id, context))
      ?.calls[toolCallId];
    expect(call?.status).toBe("claimed");

    expect(
      (await browser.result(reclaimed.capability, { applied: true })).status,
    ).toBe(200);
    expect((await submission.wait(context)).status).toBe("done");
    await harness.close(context);
  });

  test("new browser work is refused exactly at the deadline", async () => {
    let time = 100_000;
    const { harness, root, app } = await openConversation({ now: () => time });
    const browser = browserOf(app);
    try {
      const issued = (await harness.snapshot(
        BrowserCallsDoc,
        root.id,
        context,
      ))!.calls[toolCallId]!;
      time = issued.expiresAt - 1;
      const claim = await claimOf(await browser.claim("tab-a"));
      time += 1;
      expect((await browser.claim("tab-a")).status).toBe(409);
      expect((await browser.claim("tab-b")).status).toBe(409);
      expect((await browser.start(claim.capability)).status).toBe(409);
      expect((await browser.lease(claim.capability)).status).toBe(409);
      expect(
        (await browser.result(claim.capability, { applied: true })).status,
      ).toBe(409);
      expect((await browser.fail(claim.capability, "unstarted")).status).toBe(
        409,
      );
    } finally {
      await harness.close(context);
    }
  });

  test.each(["result", "fail"] as const)(
    "deadline and receipt for %s",
    async (outcome) => {
      let time = 100_000;
      const { harness, root, submission, app } = await openConversation({
        now: () => time,
      });
      const browser = browserOf(app);
      try {
        const issued = (await harness.snapshot(
          BrowserCallsDoc,
          root.id,
          context,
        ))!.calls[toolCallId]!;
        time = issued.expiresAt - 1;
        const claim = await claimOf(await browser.claim("tab-a"));
        expect((await browser.start(claim.capability)).status).toBe(200);
        expect((await browser.lease(claim.capability)).status).toBe(200);
        const original =
          outcome === "result"
            ? await browser.result(claim.capability, { applied: true })
            : await browser.fail(claim.capability, "failed");
        expect(original.status).toBe(200);
        expect((await submission.wait(context)).status).toBe("done");
        const prior = await toolResultOf(root);
        time += 1;
        const retried =
          outcome === "result"
            ? await browser.result(claim.capability, { applied: false })
            : await browser.fail(claim.capability, "stale");
        expect(retried.status).toBe(200);
        expect(await retried.json()).toEqual(await original.json());
        expect((await browser.start(claim.capability)).status).toBe(409);
        expect((await browser.lease(claim.capability)).status).toBe(409);
        expect((await browser.claim("tab-a")).status).toBe(409);
        const wrongKind =
          outcome === "result"
            ? await browser.fail(claim.capability, "failed")
            : await browser.result(claim.capability, { applied: true });
        expect(wrongKind.status).toBe(409);
        expect(await toolResultOf(root)).toEqual(prior);
      } finally {
        await harness.close(context);
      }
    },
  );

  test("an unstarted failure tells the model nothing ran", async () => {
    const { harness, root, submission, app } = await openConversation();
    const browser = browserOf(app);
    const claim = await claimOf(await browser.claim("tab-a"));
    const failed = await browser.fail(claim.capability, "unstarted");
    expect(failed.status).toBe(200);
    expect((await submission.wait(context)).status).toBe("done");
    const { result } = await toolResultOf(root);
    expect(result).toMatchObject({
      isError: true,
      content: [
        {
          type: "text",
          text: "Browser call was not started; no document operation was invoked.",
        },
      ],
    });
    await harness.close(context);
  });

  test.each(["unstarted", "stale"] as const)(
    "a first %s report after the call started tells the model it may have run, never that nothing ran",
    async (disposition) => {
      const { harness, root, submission, app } = await openConversation();
      try {
        const browser = browserOf(app);
        const claim = await claimOf(await browser.claim("tab-a"));
        expect((await browser.start(claim.capability)).status).toBe(200);
        const failed = await browser.fail(claim.capability, disposition);
        expect(failed.status).toBe(200);
        expect((await submission.wait(context)).status).toBe("done");
        const { result } = await toolResultOf(root);
        expect(result).toMatchObject({
          isError: true,
          content: [
            {
              type: "text",
              text: browserCallEndedWithoutResult("failed", toolName),
            },
          ],
        });
      } finally {
        await harness.close(context);
      }
    },
  );

  test("unknown conversations, calls and bodies are refused", async () => {
    const { harness, submission, app } = await openConversation();
    expect((await browserOf(app, "call-unknown").claim("tab-a")).status).toBe(
      404,
    );
    const invalid = await app.request(
      `${brunchRoutes.agents}/${brunchRoutes.petrinautAgent}/${routeConversationId}/${brunchRoutes.browserCalls}/${toolCallId}`,
      { method: "POST", body: JSON.stringify({ binding }) },
    );
    expect(invalid.status).toBe(400);
    expect((await browserOf(app).claim("t".repeat(257))).status).toBe(400);
    expect((await browserOf(app).claim("t".repeat(256))).status).toBe(200);
    const elsewhere = await app.request(
      `${brunchRoutes.agents}/${brunchRoutes.petrinautAgent}/other/${brunchRoutes.browserCalls}/${toolCallId}`,
      {
        method: "POST",
        body: JSON.stringify({ claimant: "tab-a", binding }),
      },
    );
    expect(elsewhere.status).toBe(404);
    await abandon(harness, submission);
  });

  test("a refusal the resolver answers is the response on every route", async () => {
    const resolved: string[] = [];
    const app = new Hono().route(
      "/conversations",
      createBrowserCallRouter({
        resolveHarness: (conversationId, request) => {
          resolved.push(conversationId);
          return request.json({ error: "forbidden" }, 403);
        },
        now: Date.now,
      }),
    );
    const base = `/conversations/${routeConversationId}/${brunchRoutes.browserCalls}`;
    const post = (path: string, body: unknown) =>
      app.request(path, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      });
    const responses = await Promise.all([
      app.request(base),
      post(`${base}/${brunchRoutes.handEdits}`, {
        binding,
        episode: "episode-1",
        seq: 0,
        revision: revisionOf("revision-1"),
      }),
      post(`${base}/${toolCallId}`, { claimant: "tab-a", binding }),
      post(`${base}/${toolCallId}/start`, { capability: "c", binding }),
    ]);
    expect(
      await Promise.all(
        responses.map(async (response): Promise<[number, unknown]> => [
          response.status,
          await response.json(),
        ]),
      ),
    ).toEqual(Array(4).fill([403, { error: "forbidden" }]));
    expect(resolved).toEqual(Array(4).fill(routeConversationId));
  });
});

describe("browser-call router: an outcome's proof before its JSON", () => {
  const callUrl = `${brunchRoutes.agents}/${brunchRoutes.petrinautAgent}/${routeConversationId}/${brunchRoutes.browserCalls}/${toolCallId}`;
  /** POST an outcome with `raw.json` spliced in under `raw.key`, so its JSON reaches the parser as written. */
  const postRaw = (
    app: Hono,
    route: "result" | "fail",
    fields: Record<string, unknown>,
    raw: { readonly key: string; readonly json: string },
  ) =>
    app.request(`${callUrl}/${route}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: `${JSON.stringify(fields).slice(0, -1)},${JSON.stringify(raw.key)}:${raw.json}}`,
    });
  /** JSON nested `depth` arrays deep. */
  const nested = (depth: number) => `${"[".repeat(depth)}${"]".repeat(depth)}`;
  /** A JSON array of `count` zeros. */
  const wide = (count: number) => `[${Array(count).fill("0").join(",")}]`;
  const outcomeFields = (capability: string) => ({
    capability,
    binding,
    toolName,
    canonicalInput: input,
  });

  test("an outcome without the claim's proof is refused 409 before its JSON is walked, however deep or wide", async () => {
    const { harness, submission, app } = await openConversation();
    try {
      const browser = browserOf(app);
      const claim = await claimOf(await browser.claim("tab-a"));
      const wrong = outcomeFields(`${claim.capability}-not`);
      for (const json of [nested(100_000), wide(300_000)])
        for (const [route, fields, key] of [
          ["result", wrong, "output"],
          ["fail", { ...wrong, disposition: "failed" }, "canonicalInput"],
        ] as const) {
          const { canonicalInput: _ignored, ...rest } = fields;
          // eslint-disable-next-line no-await-in-loop -- One request at a time.
          const response = await postRaw(
            app,
            route,
            key === "canonicalInput" ? rest : fields,
            { key, json },
          );
          expect(response.status).toBe(409);
          // eslint-disable-next-line no-await-in-loop
          expect(await response.json()).toEqual({ error: "not-issued" });
        }
      // The claim still holds, and settles normally.
      expect(
        (await browser.result(claim.capability, { applied: true })).status,
      ).toBe(200);
      expect((await submission.wait(context)).status).toBe("done");
    } finally {
      await harness.close(context);
    }
  });

  test("a claim holder's result nested deeper than its bound is refused 413 and settles nothing", async () => {
    const { harness, root, submission, app } = await openConversation();
    try {
      const browser = browserOf(app);
      const claim = await claimOf(await browser.claim("tab-a"));
      const fields = outcomeFields(claim.capability);
      const json = nested(outcomeJsonBounds.maxDepth + 1);
      for (const response of [
        await postRaw(app, "result", fields, { key: "output", json }),
        await postRaw(
          app,
          "result",
          { ...fields, output: {} },
          { key: "metadata", json },
        ),
      ]) {
        expect(response.status).toBe(413);
        // eslint-disable-next-line no-await-in-loop -- One body at a time.
        expect(await response.json()).toEqual({ error: "too-large" });
      }
      const record = (await harness.snapshot(BrowserCallsDoc, root.id, context))
        ?.calls[toolCallId];
      expect(record?.status).toBe("claimed");
      // Within the bound, the same claim settles.
      expect(
        (
          await postRaw(app, "result", fields, {
            key: "output",
            json: nested(outcomeJsonBounds.maxDepth - 1),
          })
        ).status,
      ).toBe(200);
      expect((await submission.wait(context)).status).toBe("done");
    } finally {
      await harness.close(context);
    }
  });

  test("a claim holder's wide, shallow result is accepted and recorded", async () => {
    const { harness, root, submission, app } = await openConversation();
    try {
      const browser = browserOf(app);
      const claim = await claimOf(await browser.claim("tab-a"));
      const count = 300_000;
      const response = await postRaw(
        app,
        "result",
        { ...outcomeFields(claim.capability), output: {} },
        { key: "metadata", json: `{"read":${wide(count)}}` },
      );
      expect(response.status).toBe(200);
      const record = (await harness.snapshot(BrowserCallsDoc, root.id, context))
        ?.calls[toolCallId];
      expect(record?.status).toBe("finished");
      expect(
        (record?.metadata as { read?: readonly unknown[] } | null)?.read,
      ).toHaveLength(count);
      expect((await submission.wait(context)).status).toBe("done");
    } finally {
      await harness.close(context);
    }
  });

  test.each(["result", "fail"] as const)(
    "an issued input nested deeper than the result bound still settles the call by /%s, echoed as issued",
    async (route) => {
      const { harness, root, submission, app } = await openConversation();
      try {
        const browser = browserOf(app);
        const claim = await claimOf(await browser.claim("tab-a"));
        const deepInput = JSON.parse(
          `{"nested":${nested(outcomeJsonBounds.maxDepth * 2)}}`,
        ) as JsonObject;
        await harness.commit(async (tx) => {
          const record = (await tx.doc(BrowserCallsDoc, root.id)).calls[
            toolCallId
          ];
          if (record !== undefined) record.input = deepInput;
        }, context);
        const fields = {
          ...outcomeFields(claim.capability),
          canonicalInput: deepInput,
        };
        const response = await app.request(`${callUrl}/${route}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(
            route === "result"
              ? { ...fields, output: {} }
              : { ...fields, disposition: "unstarted" },
          ),
        });
        expect(response.status).toBe(200);
        expect(
          (await harness.snapshot(BrowserCallsDoc, root.id, context))?.calls[
            toolCallId
          ]?.status,
        ).toBe(route === "result" ? "finished" : "failed");
        await submission.wait(context);
      } finally {
        await harness.close(context);
      }
    },
  );

  test.each(["result", "fail"] as const)(
    "an outcome by /%s whose canonical input is not the issued one is refused 409 before any commit",
    async (route) => {
      const { harness, app } = await openConversation();
      try {
        const browser = browserOf(app);
        const claim = await claimOf(await browser.claim("tab-a"));
        const commit = vi.spyOn(harness, "commit");
        const fields = {
          ...outcomeFields(claim.capability),
          canonicalInput: { ...input, name: "x".repeat(1_000_000) },
        };
        const response = await app.request(`${callUrl}/${route}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(
            route === "result"
              ? { ...fields, output: {} }
              : { ...fields, disposition: "failed" },
          ),
        });
        expect(response.status).toBe(409);
        expect(await response.json()).toEqual({ error: "not-issued" });
        expect(commit).not.toHaveBeenCalled();
        commit.mockRestore();
        // The claim still holds, and settles normally.
        expect(
          (await browser.result(claim.capability, { applied: true })).status,
        ).toBe(200);
      } finally {
        await harness.close(context);
      }
    },
  );
});

describe("browser-call router: early claims and committed records", () => {
  test("a claim sent before the call's issue commit waits for it and succeeds", async () => {
    const { harness, root, submission, app, answerRead } =
      await openConversation({ issueWaitMs: 3_000, issued: false });
    const browser = browserOf(app);
    // The stream would show the call now; its record does not exist yet.
    const early = browser.claim("tab-a");
    expect(
      (await harness.snapshot(BrowserCallsDoc, root.id, context))?.calls[
        toolCallId
      ],
    ).toBeUndefined();
    await answerRead();
    const claim = await claimOf(await early);
    expect(claim).toMatchObject({
      toolName,
      input,
      binding,
      expectedRevision: revisionOf("revision-1"),
    });
    expect((await browser.start(claim.capability)).status).toBe(200);
    expect(
      (await browser.result(claim.capability, { applied: true })).status,
    ).toBe(200);
    expect((await submission.wait(context)).status).toBe("done");
    await harness.close(context);
  });

  test("claims waiting for an issue commit are bounded per conversation; one beyond is refused 429 with Retry-After until a wait ends", async () => {
    const issueWaitMs = 300;
    const { harness, submission, app } = await openConversation({
      issueWaitMs,
      issued: false,
    });
    try {
      const claimUnissued = (index: number) =>
        browserOf(app, `call-unissued-${index}`).claim("tab-a");
      const waiting = Array.from({ length: maxIssueWaits }, async (_, index) =>
        claimUnissued(index),
      );
      // By now each of them has missed its record and is waiting.
      await sleep(issueWaitMs / 3);
      const refused = await claimUnissued(maxIssueWaits);
      expect(refused.status).toBe(429);
      expect(refused.headers.get("retry-after")).toBe("1");
      expect(await refused.json()).toEqual({ error: "too-many-waits" });
      expect((await Promise.all(waiting)).map(({ status }) => status)).toEqual(
        waiting.map(() => 404),
      );
      // Their waits over, a claim waits again rather than being refused.
      expect((await claimUnissued(maxIssueWaits)).status).toBe(404);
    } finally {
      await abandon(harness, submission);
    }
  });

  test("a claim whose client disconnects while it waits for the issue commit claims nothing", async () => {
    const { harness, root, submission, answerRead } = await openConversation({
      issued: false,
    });
    // The router's watch of the record waits on `polled` once the claim is waiting.
    const polled = Promise.withResolvers<void>();
    let waiting = false;
    const waited = Promise.withResolvers<void>();
    const gated = new Proxy(harness, {
      get: (target, key): unknown => {
        const value: unknown = Reflect.get(target, key, target);
        if (key !== "watchDoc" || typeof value !== "function")
          return typeof value === "function" ? value.bind(target) : value;
        return async (...args: unknown[]): Promise<unknown> => {
          if (!waiting) {
            waiting = true;
            waited.resolve();
          }
          await polled.promise;
          return Reflect.apply(value, target, args);
        };
      },
    });
    const app = new Hono().route(
      `${brunchRoutes.agents}/${brunchRoutes.petrinautAgent}`,
      createBrowserCallRouter({
        resolveHarness: () => gated,
        issueWaitMs: 3_000,
        now: Date.now,
      }),
    );
    const client = new AbortController();
    try {
      const claimed = app.request(
        `${brunchRoutes.agents}/${brunchRoutes.petrinautAgent}/${routeConversationId}/${brunchRoutes.browserCalls}/${toolCallId}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ claimant: "tab-a", binding }),
          signal: client.signal,
        },
      );
      await waited.promise;
      // The call is issued while the claim waits, and then its client goes.
      await answerRead();
      await vi.waitFor(async () => {
        expect(
          (await harness.snapshot(BrowserCallsDoc, root.id, context))?.calls[
            toolCallId
          ]?.status,
        ).toBe("pending");
      });
      client.abort();
      polled.resolve();
      await Promise.resolve(claimed).catch(() => undefined);
      expect(
        (await harness.snapshot(BrowserCallsDoc, root.id, context))?.calls[
          toolCallId
        ],
      ).toMatchObject({ status: "pending", claimed: false });
    } finally {
      polled.resolve();
      await abandon(harness, submission);
    }
  });

  test("a claim for a call never issued waits only its bound", async () => {
    const { harness, submission, app } = await openConversation({
      issueWaitMs: 200,
    });
    const started = Date.now();
    expect((await browserOf(app, "call-unknown").claim("tab-a")).status).toBe(
      404,
    );
    const waited = Date.now() - started;
    expect(waited).toBeGreaterThanOrEqual(150);
    expect(waited).toBeLessThan(2_000);
    await abandon(harness, submission);
  });

  test("a waiting claim answers 404 and ends its watch of the calls document when its request aborts", async () => {
    const { harness, submission, app } = await openConversation({
      issueWaitMs: 3_000,
    });
    const watchDoc = vi.spyOn(harness, "watchDoc");
    const watches = () =>
      watchDoc.mock.results.map(
        ({ value }) =>
          value as Promise<{ readonly closed: Promise<unknown> } | undefined>,
      );
    const unknownCall = `${brunchRoutes.agents}/${brunchRoutes.petrinautAgent}/${routeConversationId}/${brunchRoutes.browserCalls}/call-unknown`;
    const abort = new AbortController();
    const claim = app.request(
      new Request(`http://localhost${unknownCall}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ claimant: "tab-a", binding }),
        signal: abort.signal,
      }),
    );
    await vi.waitFor(() => {
      expect(watches()).toHaveLength(1);
    });
    const started = Date.now();
    abort.abort();
    expect((await claim).status).toBe(404);
    expect(Date.now() - started).toBeLessThan(1_000);
    // A watch ends once stopped: its `closed` settles.
    const [watch] = watches();
    expect(await watch).toBeDefined();
    await (
      await watch
    )?.closed;
    await abandon(harness, submission);
  });

  test("every call's committed output and metadata are readable by tool call ID, without capabilities", async () => {
    const { harness, submission, app } = await openConversation();
    const browser = browserOf(app);
    const claim = await claimOf(await browser.claim("tab-a"));
    expect((await browser.start(claim.capability)).status).toBe(200);
    await browser.result(claim.capability, { applied: true });
    expect((await submission.wait(context)).status).toBe("done");

    const response = await app.request(
      `${brunchRoutes.agents}/${brunchRoutes.petrinautAgent}/${routeConversationId}/${brunchRoutes.browserCalls}`,
    );
    expect(response.status).toBe(200);
    const { calls } = (await response.json()) as {
      calls: Record<string, Record<string, unknown>>;
    };
    expect(calls[readCallId]).toMatchObject({
      toolName: "petrinaut_get_net",
      status: "settled",
      output: { title: "Net" },
      metadata: readMetadata,
      callIndex: 0,
    });
    expect(calls[toolCallId]).toMatchObject({
      toolCallId,
      toolName,
      input,
      status: "settled",
      output: { applied: true },
      metadata: { verified: true },
      callIndex: 0,
    });
    expect(Object.keys(calls[toolCallId] ?? {}).toSorted()).toEqual(
      [
        "admittable",
        "callIndex",
        "expiresAt",
        "input",
        "issuedEntry",
        "metadata",
        "output",
        "status",
        "toolCallId",
        "toolName",
      ].toSorted(),
    );
    expect(
      (
        await app.request(
          `${brunchRoutes.agents}/${brunchRoutes.petrinautAgent}/other/${brunchRoutes.browserCalls}`,
        )
      ).status,
    ).toBe(404);
    await harness.close(context);
  });

  test("each call's view carries its expiry and whether a browser may still act on it, on the router's clock", async () => {
    let time = 100_000;
    const { harness, root, app } = await openConversation({ now: () => time });
    const browser = browserOf(app);
    const views = async () =>
      (
        (await (
          await app.request(
            `${brunchRoutes.agents}/${brunchRoutes.petrinautAgent}/${routeConversationId}/${brunchRoutes.browserCalls}`,
          )
        ).json()) as { calls: Record<string, BrowserCallView> }
      ).calls;
    try {
      const issued = (await harness.snapshot(
        BrowserCallsDoc,
        root.id,
        context,
      ))!.calls[toolCallId]!;
      await claimOf(await browser.claim("tab-a"));
      time = issued.expiresAt - 1;
      expect(await views()).toMatchObject({
        [toolCallId]: {
          status: "claimed",
          expiresAt: issued.expiresAt,
          admittable: true,
        },
        [readCallId]: { status: "settled", admittable: false },
      });
      time += 1;
      expect((await views())[toolCallId]).toMatchObject({
        status: "claimed",
        expiresAt: issued.expiresAt,
        admittable: false,
      });
    } finally {
      await harness.close(context);
    }
  });

  test("a call whose tool task ended before it could collect an outcome is listed not admittable", async () => {
    const { harness, root, app } = await openConversation();
    const browser = browserOf(app);
    try {
      await claimOf(await browser.claim("tab-a"));
      // The call's owner ends without its `cancel`, as at Pi Durable's
      // restart limit: here the read's tool task, which has completed.
      await harness.commit(async (tx) => {
        const { calls } = await tx.doc(BrowserCallsDoc, root.id);
        calls[toolCallId]!.task = calls[readCallId]!.task;
      }, context);
      const { calls } = (await (
        await app.request(
          `${brunchRoutes.agents}/${brunchRoutes.petrinautAgent}/${routeConversationId}/${brunchRoutes.browserCalls}`,
        )
      ).json()) as { calls: Record<string, BrowserCallView> };
      expect(calls[toolCallId]).toMatchObject({
        status: "claimed",
        admittable: false,
      });
    } finally {
      await harness.close(context);
    }
  });
});

const routePrefix = `${brunchRoutes.agents}/${brunchRoutes.petrinautAgent}`;
const handEditsUrl = (conversationId = routeConversationId) =>
  `${routePrefix}/${conversationId}/${brunchRoutes.browserCalls}/${brunchRoutes.handEdits}`;

/** POST a hand-edit report to `app`; `body` is sent as is. */
const postHandEdit = (
  app: Hono,
  body: unknown,
  conversationId = routeConversationId,
) =>
  app.request(handEditsUrl(conversationId), {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });

const report = (episode: string, seq: number, revision: string) => ({
  binding,
  episode,
  seq,
  revision,
});

type Admitted = {
  readonly reportId: string;
  readonly submission: SubmissionId;
  readonly placement: string;
};

const admittedOf = async (response: Response) => {
  expect(response.status).toBe(200);
  return (await response.json()) as Admitted;
};

/** The `brunch.hand-edit` entries of `conversation`, oldest first. */
const notesOf = async (conversation: Conversation) =>
  (await allEntries(conversation)).filter(
    ({ kind }) => kind === handEditEntryKind,
  );

/**
 * A conversation answering `responses` through a recording faux model, with
 * `extensions` installed, bound to `binding` unless `bound` is false, and the
 * router mounted as the server mounts it.
 */
const openNoteConversation = async ({
  responses,
  extensions = [],
  bound = true,
}: {
  readonly responses: readonly FauxResponseStep[];
  readonly extensions?: readonly Extension[];
  readonly bound?: boolean;
}) => {
  const { models, model, requests } = recordingModel(responses);
  const registry = createRegistry();
  for (const extension of extensions) registry.install(extension);
  const harness = await Harness.open(
    new MemoryStorage(),
    { models, registry },
    context,
  );
  const root = await harness.root(context, { agent: { model } });
  if (bound)
    await harness.commit(
      (tx) =>
        bindBrowserDocument(tx, root.id, {
          conversationId: routeConversationId,
          documentId: "net-1",
        }),
      context,
    );
  const app = new Hono().route(
    routePrefix,
    createBrowserCallRouter({
      now: Date.now,
      resolveHarness: (conversationId) =>
        conversationId === routeConversationId ? harness : undefined,
    }),
  );
  return { harness, root, app, requests };
};

/** Answer one input and settle. */
const converse = async (conversation: Conversation, text: string) =>
  (
    await (
      await conversation.submit({ type: "input", content: text }, context)
    ).wait(context)
  ).status;

describe("browser-call router: hand-edit reports", () => {
  test("an idle report admits exactly one note, placed at once, and starts no run", async () => {
    const { harness, root, app, requests } = await openNoteConversation({
      responses: [fauxAssistantMessage("first answer")],
    });
    try {
      expect(await converse(root, "hello")).toBe("done");
      const admitted = await admittedOf(
        await postHandEdit(
          app,
          report("episode-1", 0, revisionOf("revision-2")),
        ),
      );
      expect(admitted).toMatchObject({
        reportId: "episode-1:0",
        placement: "done",
      });

      await root.waitForIdle(context);
      expect(
        (await harness.snapshot(LiveDoc, root.id, context))?.run,
      ).toBeUndefined();
      expect(requests).toHaveLength(1);
      const entries = await allEntries(root);
      expect(kindsOf(entries)).toEqual([
        "pi.user",
        "pi.assistant",
        handEditEntryKind,
      ]);
      expect(entries.at(-1)).toMatchObject({
        data: {
          episode: "episode-1",
          reportId: "episode-1:0",
          revision: revisionOf("revision-2"),
        },
        model: [
          {
            role: "user",
            content: renderHandEditNote(revisionOf("revision-2")),
          },
        ],
      });
      expect(
        await (
          await harness.submission(admitted.submission, context)
        )?.status(context),
      ).toMatchObject({
        type: "write",
        requestId: "brunch.hand-edit:episode-1:0",
      });
    } finally {
      await harness.close(context);
    }
  });

  test.each([
    ["free text", "revision-2"],
    ["uppercase hex", revisionOf("revision-2").toUpperCase()],
    ["a prefix", `sha256:${revisionOf("revision-2")}`],
    ["one digit short", revisionOf("revision-2").slice(1)],
  ])(
    "a report whose revision is %s, not a document hash, is refused with 400 and admits nothing",
    async (_, revision) => {
      const { harness, root, app } = await openNoteConversation({
        responses: [],
      });
      try {
        const refused = await postHandEdit(
          app,
          report("episode-1", 0, revision),
        );
        expect(refused.status).toBe(400);
        expect(await notesOf(root)).toEqual([]);
        await admittedOf(
          await postHandEdit(
            app,
            report("episode-1", 1, revisionOf("revision-2")),
          ),
        );
        expect(await notesOf(root)).toHaveLength(1);
      } finally {
        await harness.close(context);
      }
    },
  );

  test.each([
    ["a NUL in its episode", "episode\u00001", 0],
    ["a C1 control (NEL) in its episode", "episode\u00851", 0],
    ["a lone surrogate in its episode", "episode-\uD83D", 0],
    // Reserved for the IDs the server makes, such as its notes' `brunch.hand-edit:…`.
    ["an episode in the server's ID prefix", "brunch.hand-edit:episode-1", 0],
  ])(
    "a report with %s is refused with 400 before its conversation is resolved",
    async (_, episode, seq) => {
      const resolveHarness = vi.fn<ResolveHarness>(() => undefined);
      const app = new Hono().route(
        routePrefix,
        createBrowserCallRouter({ now: Date.now, resolveHarness }),
      );
      const refused = await postHandEdit(
        app,
        report(episode, seq, revisionOf("revision-2")),
      );
      expect(refused.status).toBe(400);
      expect(resolveHarness).not.toHaveBeenCalled();
    },
  );

  test("a retried report admits nothing more and returns the first submission", async () => {
    const { harness, root, app } = await openNoteConversation({
      responses: [],
    });
    try {
      const first = await admittedOf(
        await postHandEdit(
          app,
          report("episode-1", 0, revisionOf("revision-2")),
        ),
      );
      const retried = await Promise.all(
        [0, 1].map(async () =>
          admittedOf(
            await postHandEdit(
              app,
              report("episode-1", 0, revisionOf("revision-2")),
            ),
          ),
        ),
      );
      expect(retried).toEqual([first, first]);
      expect(await notesOf(root)).toHaveLength(1);
    } finally {
      await harness.close(context);
    }
  });

  test("a report under a new episode or seq admits a new note, even for a revision already reported", async () => {
    const { harness, root, app } = await openNoteConversation({
      responses: [],
    });
    try {
      const reports = [
        report("episode-1", 0, revisionOf("revision-2")),
        report("episode-1", 1, revisionOf("revision-3")),
        // The user edits back to revision-2 after a later view: a new episode.
        report("episode-2", 0, revisionOf("revision-2")),
      ];
      const admitted: Admitted[] = [];
      for (const body of reports)
        // eslint-disable-next-line no-await-in-loop -- Reports arrive in order.
        admitted.push(await admittedOf(await postHandEdit(app, body)));
      expect(new Set(admitted.map(({ submission }) => submission)).size).toBe(
        3,
      );
      expect((await notesOf(root)).map(({ data }) => data as unknown)).toEqual([
        {
          episode: "episode-1",
          reportId: "episode-1:0",
          revision: revisionOf("revision-2"),
        },
        {
          episode: "episode-1",
          reportId: "episode-1:1",
          revision: revisionOf("revision-3"),
        },
        {
          episode: "episode-2",
          reportId: "episode-2:0",
          revision: revisionOf("revision-2"),
        },
      ]);
    } finally {
      await harness.close(context);
    }
  });

  /** Post `count` new reports of `episode` in order, each admitted. */
  const admitReports = async (app: Hono, episode: string, count: number) => {
    const admitted: Admitted[] = [];
    for (let seq = 0; seq < count; seq++) {
      // eslint-disable-next-line no-await-in-loop -- Reports arrive in order.
      const response = await postHandEdit(
        app,
        report(episode, seq, revisionOf(`revision-${seq}`)),
      );
      // eslint-disable-next-line no-await-in-loop
      admitted.push(await admittedOf(response));
    }
    return admitted;
  };

  test("a new report while the bound of placed reports is unread is refused 429; a retry is not; a turn's read lets reports in again", async () => {
    const { harness, root, app, requests } = await openNoteConversation({
      responses: [fauxAssistantMessage("first"), fauxAssistantMessage("read")],
    });
    try {
      expect(await converse(root, "hello")).toBe("done");
      const admitted = await admitReports(
        app,
        "episode-1",
        maxUnreadHandEditReports,
      );
      expect(admitted.every(({ placement }) => placement === "done")).toBe(
        true,
      );
      const refused = await postHandEdit(
        app,
        report(
          "episode-1",
          maxUnreadHandEditReports,
          revisionOf("revision-next"),
        ),
      );
      expect(refused.status).toBe(429);
      expect(await refused.json()).toEqual({ error: "too-many-unread" });
      // A retry of an admitted report still answers with its first submission.
      expect(
        await admittedOf(
          await postHandEdit(
            app,
            report("episode-1", 0, revisionOf("revision-0")),
          ),
        ),
      ).toEqual(admitted[0]);
      expect(await notesOf(root)).toHaveLength(maxUnreadHandEditReports);

      // A turn reads every note admitted, none merged or dropped, and the next report is let in.
      expect(await converse(root, "what changed?")).toBe("done");
      const read = shapeOf(requests[1]!);
      expect(
        admitted.map((_admitted, seq) =>
          read.includes(
            `user:${renderHandEditNote(revisionOf(`revision-${seq}`))}`,
          ),
        ),
      ).toEqual(admitted.map(() => true));
      await admittedOf(
        await postHandEdit(
          app,
          report(
            "episode-1",
            maxUnreadHandEditReports,
            revisionOf("revision-next"),
          ),
        ),
      );
    } finally {
      await harness.close(context);
    }
  });

  test("reports queued behind a busy turn count against the bound until a model request reads them", async () => {
    const hold = holdTool();
    const { harness, root, app } = await openNoteConversation({
      responses: [call("hold", "h1"), fauxAssistantMessage("answer")],
      extensions: [defineExtension({ name: "hold", tools: [hold.tool] })],
    });
    try {
      const input = await root.submit(
        { type: "input", content: "go" },
        context,
      );
      await hold.started;
      const admitted = await admitReports(
        app,
        "episode-1",
        maxUnreadHandEditReports,
      );
      expect(admitted.every(({ placement }) => placement === "queued")).toBe(
        true,
      );
      expect(
        (
          await postHandEdit(
            app,
            report(
              "episode-1",
              maxUnreadHandEditReports,
              revisionOf("revision-next"),
            ),
          )
        ).status,
      ).toBe(429);
      hold.release();
      expect((await input.wait(context)).status).toBe("done");
      await root.waitForIdle(context);
      expect(await notesOf(root)).toHaveLength(maxUnreadHandEditReports);
      await admittedOf(
        await postHandEdit(
          app,
          report(
            "episode-1",
            maxUnreadHandEditReports,
            revisionOf("revision-next"),
          ),
        ),
      );
    } finally {
      await harness.close(context);
    }
  });

  test("a report during a tool round is queued, lands after the round's results, and starts no second run", async () => {
    const hold = holdTool();
    const { harness, root, app, requests } = await openNoteConversation({
      responses: [call("hold", "h1"), fauxAssistantMessage("answer")],
      extensions: [defineExtension({ name: "hold", tools: [hold.tool] })],
    });
    try {
      const input = await root.submit(
        { type: "input", content: "go" },
        context,
      );
      await hold.started;
      const admitted = await admittedOf(
        await postHandEdit(
          app,
          report("episode-1", 0, revisionOf("revision-2")),
        ),
      );
      expect(admitted.placement).toBe("queued");
      expect(await notesOf(root)).toHaveLength(0);
      hold.release();
      expect((await input.wait(context)).status).toBe("done");
      await root.waitForIdle(context);
      expect(kindsOf(await allEntries(root))).toEqual([
        "pi.user",
        "pi.system",
        "pi.assistant(h1)",
        "pi.tool-result(h1)",
        handEditEntryKind,
        "pi.assistant",
      ]);
      expect(requests).toHaveLength(2);
      expect(shapeOf(requests[1]!).at(-1)).toBe(
        `user:${renderHandEditNote(revisionOf("revision-2"))}`,
      );
    } finally {
      await harness.close(context);
    }
  });

  test("unknown conversations get 404, malformed bodies 400, and a wrong or missing binding 409, writing nothing", async () => {
    const { harness, root, app } = await openNoteConversation({
      responses: [],
    });
    const unbound = await openNoteConversation({
      responses: [],
      bound: false,
    });
    try {
      const valid = report("episode-1", 0, revisionOf("revision-2"));
      // As the claim route: the body parses first, then the conversation resolves.
      expect((await postHandEdit(app, valid, "other")).status).toBe(404);
      expect(
        (
          await app.request(
            `${routePrefix}/other/${brunchRoutes.browserCalls}/${toolCallId}`,
            {
              method: "POST",
              body: JSON.stringify({ claimant: "tab-a", binding }),
            },
          )
        ).status,
      ).toBe(404);
      const malformed: unknown[] = [
        "not json",
        {},
        { ...valid, binding: undefined },
        { ...valid, episode: "" },
        { ...valid, episode: "e".repeat(129) },
        { ...valid, seq: -1 },
        { ...valid, seq: 1.5 },
        { ...valid, seq: "0" },
        { ...valid, revision: "" },
        { ...valid, revision: 2 },
      ];
      const statuses = await Promise.all(
        malformed.map(async (body) => (await postHandEdit(app, body)).status),
      );
      expect(statuses).toEqual(malformed.map(() => 400));
      expect(
        await (await postHandEdit(app, "not json", "other")).json(),
      ).toEqual({ error: "invalid-body" });

      const wrong = await postHandEdit(app, {
        ...valid,
        binding: canonicalContent({
          conversationId: routeConversationId,
          documentId: "x",
        }),
      });
      expect(wrong.status).toBe(409);
      expect(await wrong.json()).toEqual({ error: "wrong-binding" });
      expect((await postHandEdit(unbound.app, valid)).status).toBe(409);

      expect(await notesOf(root)).toHaveLength(0);
      expect(await notesOf(unbound.root)).toHaveLength(0);
      expect(
        (await harness.snapshot(BrowserCallsDoc, root.id, context))?.calls ??
          {},
      ).toEqual({});
    } finally {
      await Promise.all([
        harness.close(context),
        unbound.harness.close(context),
      ]);
    }
  });
});

/** A server-side stand-in for a browser net read rendered with its revision, as the browser's rendering produces it. */
const standInRead = (revision: string) =>
  defineExtension({
    name: "stand-in-read",
    tools: [
      defineTool({
        name: "petrinaut_get_net",
        description: "Reads the net.",
        parameters: obj({}),
        execute: async () => ({
          output: [
            { type: "text", text: renderNetRead({ title: "Net" }, revision) },
          ],
          details: withNetViewMark({}, { kind: "read", revision }),
        }),
      }),
    ],
  });

describe("browser-call router: hand-edit reports through the server", () => {
  test("the model's next request carries the note, the view is stale after it, and the note is never streamed", async () => {
    const { models, model, requests } = recordingModel([
      call("petrinaut_get_net", "read-1"),
      fauxAssistantMessage("Read it."),
      fauxAssistantMessage("I will read the net again first."),
    ]);
    const { server, send, conversation } = openMemoryServer({
      models,
      model,
      extensions: [standInRead(revisionOf("revision-1"))],
    });
    server.app.route(
      "/conversations",
      createBrowserCallRouter({
        now: Date.now,
        // As `startDurableAgentsServer`: ownership is the registry's acquire.
        resolveHarness: async (conversationId) =>
          (await server.conversations.acquire(conversationId))?.harness,
      }),
    );
    const chatId = "chat-hand-edit";
    try {
      await drain(await send(chatId, "m1", "Read the net."));
      const { harness, root } = await conversation(chatId);
      await root.waitForIdle(context);
      expect(visibleNetView(await root.context(context))).toMatchObject({
        state: "current",
        revision: revisionOf("revision-1"),
      });
      await harness.commit(
        (tx) =>
          bindBrowserDocument(tx, root.id, {
            conversationId: chatId,
            documentId: "net-1",
          }),
        context,
      );
      const chatBinding = canonicalContent({
        conversationId: chatId,
        documentId: "net-1",
      });

      const response = await server.app.request(
        `/conversations/${chatId}/${brunchRoutes.browserCalls}/${brunchRoutes.handEdits}`,
        {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            ...report("episode-1", 0, revisionOf("revision-2")),
            binding: chatBinding,
          }),
        },
      );
      expect(response.headers.get("content-type")).toMatch(
        /^application\/json/u,
      );
      expect(await admittedOf(response)).toMatchObject({ placement: "done" });
      expect(
        (
          await server.app.request(
            `/conversations/unknown/${brunchRoutes.browserCalls}/${brunchRoutes.handEdits}`,
            {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify(
                report("episode-1", 0, revisionOf("revision-2")),
              ),
            },
          )
        ).status,
      ).toBe(404);

      expect(visibleNetView(await root.context(context))).toMatchObject({
        state: "stale",
        seen: revisionOf("revision-1"),
        edited: revisionOf("revision-2"),
      });
      expect(requests).toHaveLength(2);

      const chunks = await drain(await send(chatId, "m2", "Rename it."));
      expect(requests).toHaveLength(3);
      expect(shapeOf(requests[2]!).slice(-2)).toEqual([
        `user:${renderHandEditNote(revisionOf("revision-2"))}`,
        "user:Rename it.",
      ]);
      expect(JSON.stringify(chunks)).not.toContain("hand-edit");
      expect(JSON.stringify(chunks)).toContain(
        "I will read the net again first.",
      );
    } finally {
      await server.close();
    }
  });
});

/** End a test whose call is never answered: abort the run and close. */
const abandon = async (harness: Harness, submission: Submission) => {
  const conversation = await harness.root(context);
  await conversation.abort(context);
  await submission.wait(context);
  await harness.close(context);
};

describe("browser-call router: a settled result's document revisions", () => {
  const postResult = (app: Hono, metadata: unknown) =>
    app.request(
      `${routePrefix}/${routeConversationId}/${brunchRoutes.browserCalls}/${toolCallId}/result`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          capability: "capability-1",
          binding,
          toolName: "setNetTitle",
          canonicalInput: {},
          output: { title: "Net" },
          metadata,
        }),
      },
    );

  test.each([
    ["free text before", { documentRevision: { before: "revision-1" } }],
    [
      "free text after",
      {
        documentRevision: {
          before: revisionOf("revision-1"),
          after: "<net-view>",
        },
      },
    ],
    ["a revision that is not an object", { documentRevision: "revision-1" }],
    [
      "uppercase hex",
      { documentRevision: { after: revisionOf("revision-2").toUpperCase() } },
    ],
  ])(
    "a result whose metadata carries %s is refused with 400 before its conversation is resolved",
    async (_, metadata) => {
      const resolveHarness = vi.fn<ResolveHarness>(() => undefined);
      const app = new Hono().route(
        routePrefix,
        createBrowserCallRouter({ now: Date.now, resolveHarness }),
      );
      const response = await postResult(app, metadata);
      expect(response.status).toBe(400);
      expect(resolveHarness).not.toHaveBeenCalled();
    },
  );

  test.each([
    ["no metadata", undefined],
    ["metadata without a document revision", { readBack: {} }],
    [
      "document hashes",
      {
        documentRevision: {
          before: revisionOf("revision-1"),
          after: revisionOf("revision-2"),
        },
      },
    ],
  ])("a result with %s reaches its conversation", async (_, metadata) => {
    const resolveHarness = vi.fn<ResolveHarness>(() => undefined);
    const app = new Hono().route(
      routePrefix,
      createBrowserCallRouter({ now: Date.now, resolveHarness }),
    );
    const response = await postResult(app, metadata);
    expect(response.status).toBe(404);
    expect(resolveHarness).toHaveBeenCalledOnce();
  });
});
