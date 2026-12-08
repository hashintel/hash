/**
 * The browser half of a waiting browser call over HTTP, after Brunch's
 * `apps/brunch-agent/src/server/http/browser-calls.ts`, under the owner's
 * claim rule. Mounted where the server serves a conversation's agent:
 *
 * - `POST <id>/browser-calls/<callId>` claims, with
 *   `browserCallClaimBodySchema` and a claimant of at most 256 characters; a
 *   claim for a call not yet issued waits up to `issueWaitMs` for its issue
 *   commit before answering 404;
 * - `POST …/start` says the holder is executing it, with the lease body;
 * - `POST …/lease`, `…/result` and `…/fail` take the library's bodies; a
 *   result whose `metadata.documentRevision` is not the editor's revisions
 *   (`resultMetadataRefusal`) is refused with 400 before any storage is read;
 * - `GET <id>/browser-calls` reads every call's committed record, without its
 *   capability, with its expiry and whether a browser may still act on it:
 *   what a panel replays after a reload;
 * - `POST <id>/browser-calls/hand-edits` admits a panel's hand-edit report,
 *   with `handEditReportBodySchema`, as a stored note the model reads
 *   (`reportHandEdit`); a report `handEditRefusal` refuses is refused with
 *   400 before any storage is read, and a wrong binding with 409. It answers with
 *   the note's submission and is never streamed.
 *
 * The caller's ownership middleware runs before these routes; the capability
 * proves the claim, not the user.
 */
import {
  BACKGROUND_CONTEXT,
  withAbortSignal,
} from "@earendil-works/chord/context";
import {
  type ConversationId,
  type Harness,
  type JsonObject,
  ROOT_CONVERSATION_ID,
} from "@earendil-works/pi-durable";
import { type Context, Hono } from "hono";
import * as v from "valibot";

import {
  brunchRoutes,
  browserCallClaimBodySchema,
  browserCallFailureBodySchema,
  browserCallLeaseBodySchema,
  browserCallResultBodySchema,
  handEditReportBodySchema,
} from "@hashintel/brunch-agent";

import { parseStoredId } from "../shared/stored-id";
import {
  admitsBrowser,
  type BrowserCallRecord,
  BrowserCallsDoc,
  claimBrowserCallAs,
  failBrowserCall,
  finishBrowserCall,
  renewBrowserCall,
  startBrowserCall,
} from "./browser-call";
import { resultMetadataRefusal } from "./document-revision";
import { handEditRefusal, reportHandEdit } from "./hand-edit";

/** The longest claimant, a tab's ID, a claim may name: it is stored on the call's record. */
const maxClaimantLength = 256;

/** The library's claim body, with its claimant bounded. */
const claimBodySchema = v.object({
  ...browserCallClaimBodySchema.entries,
  claimant: v.pipe(
    browserCallClaimBodySchema.entries.claimant,
    v.maxLength(maxClaimantLength),
  ),
});

/** A start: the claim's proof, as the lease body carries it. */
export const browserCallStartBodySchema = browserCallLeaseBodySchema;

export type BrowserCallStartBody = v.InferOutput<
  typeof browserCallStartBodySchema
>;

/**
 * The open Harness serving a conversation, by the conversation ID in the
 * route; `undefined` when none does, and a response when the request may not
 * reach it, which is then the route's answer.
 */
export type ResolveHarness = (
  conversationId: string,
  request: Context,
) => Resolved | Promise<Resolved>;

type Resolved = Harness | Response | undefined;

const callRoute =
  `/:conversationId/${brunchRoutes.browserCalls}/:callId` as const;

const context = BACKGROUND_CONTEXT;

const readBody = async <Schema extends v.GenericSchema>(
  context: Context,
  schema: Schema,
): Promise<v.InferOutput<Schema> | undefined> => {
  const body: unknown = await context.req.json().catch(() => undefined);
  const parsed = v.safeParse(schema, body);
  return parsed.success ? parsed.output : undefined;
};

const claimStatusCodes = {
  "not-issued": 404,
  "wrong-binding": 403,
  started: 409,
  ended: 409,
} as const;

/**
 * How long a claim waits for its call's issue commit. AI SDK's stream shows a
 * tool call once its assistant entry commits, and the panel claims it then;
 * the tool task issues the call a scheduling step later, so a first claim
 * nearly always arrived before the record. Brunch's panel retries a 404 for
 * 6 s, so a wait inside that leaves it its retries for anything slower.
 */
export const defaultIssueWaitMs = 3_000;

/**
 * Wait until `toolCallId`'s record is committed, `deadline` passes or
 * `signal` aborts, watching the calls document. Returns at once when the
 * conversation has no calls document to watch; the claim before this wait
 * creates it, so that means the conversation is gone. The watch ends
 * whichever way the wait does.
 */
const waitForIssue = async (
  harness: Harness,
  conversationId: ConversationId,
  toolCallId: string,
  deadline: number,
  signal: AbortSignal,
) => {
  const watch = await harness.watchDoc(
    BrowserCallsDoc,
    conversationId,
    context,
  );
  if (watch === undefined) return;
  try {
    if (watch.value.calls[toolCallId] !== undefined) return;
    await new Promise<void>((resolve) => {
      const stopWaiting = () => {
        clearTimeout(timer);
        signal.removeEventListener("abort", stopWaiting);
        resolve();
      };
      const timer = setTimeout(stopWaiting, Math.max(0, deadline - Date.now()));
      signal.addEventListener("abort", stopWaiting, { once: true });
      if (signal.aborted) stopWaiting();
      watch.start(async (call) => {
        if (
          call.kind === "failed" ||
          call.value.calls[toolCallId] !== undefined
        )
          stopWaiting();
      });
      void watch.closed.then(() => stopWaiting());
    });
  } finally {
    await watch.stop();
  }
};

/**
 * A call's committed record as a panel replays it: no capability, claimant
 * or tasks, and no `failure`. A failure keeps `output` at `null`, which is
 * all a panel needs to tell a kept failure from a kept result; any failure
 * the model received is in history.
 */
export type BrowserCallView = Pick<
  BrowserCallRecord,
  | "toolCallId"
  | "toolName"
  | "input"
  | "status"
  | "output"
  | "metadata"
  | "issuedEntry"
  | "callIndex"
  | "expiresAt"
> & {
  /** Whether a browser may still claim, start, renew or answer it (`admitsBrowser`). */
  readonly admittable: boolean;
};

const viewOf = (
  {
    toolCallId,
    toolName,
    input,
    status,
    output,
    metadata,
    issuedEntry,
    callIndex,
    expiresAt,
  }: BrowserCallRecord,
  admittable: boolean,
): BrowserCallView => ({
  toolCallId,
  toolName,
  input,
  status,
  output,
  metadata,
  ...(issuedEntry === undefined ? {} : { issuedEntry }),
  ...(callIndex === undefined ? {} : { callIndex }),
  expiresAt,
  admittable,
});

/** The browser-call routes over the Harness `resolveHarness` names; calls live in its root conversation. */
export const createBrowserCallRouter = ({
  resolveHarness,
  issueWaitMs = defaultIssueWaitMs,
  now,
}: {
  readonly resolveHarness: ResolveHarness;
  /** How long a claim for a call not yet issued waits for it; `defaultIssueWaitMs` when omitted. */
  readonly issueWaitMs?: number;
  /** The same clock passed to the Harness (wall clock in production). */
  readonly now: () => number;
}): Hono => {
  const router = new Hono();
  const conversationId = ROOT_CONVERSATION_ID;

  // A conversation ID is its storage key: one the storage would not keep as it is never reaches it.
  router.use("/:conversationId/*", async (request, next) =>
    parseStoredId(request.req.param("conversationId")) === undefined
      ? request.json({ error: "invalid-conversation-id" }, 400)
      : next(),
  );

  /**
   * The route's Harness and call ID, after its body parsed and `refuse`, if
   * given, found nothing to refuse in it: both before the Harness is resolved,
   * so a refused body reaches no storage.
   */
  const addressed = async <Schema extends v.GenericSchema>(
    request: Context,
    schema: Schema,
    refuse?: (body: v.InferOutput<Schema>) => Response | undefined,
  ) => {
    const body = await readBody(request, schema);
    if (body === undefined)
      return { response: request.json({ error: "invalid-body" }, 400) };
    const refusal = refuse?.(body);
    if (refusal !== undefined) return { response: refusal };
    const params = request.req.param();
    const harness = await resolveHarness(params.conversationId ?? "", request);
    if (harness === undefined)
      return {
        response: request.json({ error: "unknown-conversation" }, 404),
      };
    if (harness instanceof Response) return { response: harness };
    return { harness, body, toolCallId: params.callId ?? "" };
  };

  router.get(
    `/:conversationId/${brunchRoutes.browserCalls}`,
    async (request) => {
      request.header("Cache-Control", "no-store");
      const harness = await resolveHarness(
        request.req.param("conversationId"),
        request,
      );
      if (harness === undefined)
        return request.json({ error: "unknown-conversation" }, 404);
      if (harness instanceof Response) return harness;
      const calls =
        (await harness.snapshot(BrowserCallsDoc, conversationId, context))
          ?.calls ?? {};
      const at = now();
      const views = await Promise.all(
        Object.entries(calls).map(
          async ([toolCallId, record]) =>
            [
              toolCallId,
              viewOf(record, await admitsBrowser(harness, record, at, context)),
            ] as const,
        ),
      );
      return request.json({ calls: Object.fromEntries(views) });
    },
  );

  // Before the claim route, which would otherwise take `hand-edits` for a call ID.
  router.post(
    `/:conversationId/${brunchRoutes.browserCalls}/${brunchRoutes.handEdits}`,
    async (request) => {
      request.header("Cache-Control", "no-store");
      const target = await addressed(
        request,
        handEditReportBodySchema,
        (body) => {
          const refusal = handEditRefusal(body);
          return refusal === undefined
            ? undefined
            : request.json({ error: refusal }, 400);
        },
      );
      if ("response" in target) return target.response;
      const outcome = await reportHandEdit(
        target.harness,
        conversationId,
        target.body,
        context,
      );
      if (outcome.status === "unknown-conversation")
        return request.json({ error: outcome.status }, 404);
      if (outcome.status === "wrong-binding")
        return request.json({ error: outcome.status }, 409);
      const { reportId, submission, placement } = outcome;
      return request.json({ reportId, submission, placement });
    },
  );

  router.post(callRoute, async (request) => {
    request.header("Cache-Control", "no-store");
    const target = await addressed(request, claimBodySchema);
    if ("response" in target) return target.response;
    const { signal } = request.req.raw;
    // A claim whose client has gone is not committed: no tab would hold it.
    const claim = () =>
      claimBrowserCallAs(
        target.harness,
        conversationId,
        target.toolCallId,
        target.body,
        withAbortSignal(signal, context),
        now,
      );
    let outcome = await claim();
    if (outcome.status === "not-issued" && issueWaitMs > 0) {
      await waitForIssue(
        target.harness,
        conversationId,
        target.toolCallId,
        Date.now() + issueWaitMs,
        signal,
      );
      if (signal.aborted) return request.json({ error: "not-issued" }, 404);
      outcome = await claim();
    }
    return outcome.status === "claimed"
      ? request.json(outcome.claim)
      : request.json(
          { error: outcome.status },
          claimStatusCodes[outcome.status],
        );
  });

  router.post(`${callRoute}/start`, async (request) => {
    const target = await addressed(request, browserCallStartBodySchema);
    if ("response" in target) return target.response;
    return (await startBrowserCall(
      target.harness,
      conversationId,
      target.toolCallId,
      target.body,
      context,
      now,
    )) === "started"
      ? request.json({ started: true })
      : request.json({ error: "not-claimed" }, 409);
  });

  router.post(`${callRoute}/lease`, async (request) => {
    const target = await addressed(request, browserCallLeaseBodySchema);
    if ("response" in target) return target.response;
    return (await renewBrowserCall(
      target.harness,
      conversationId,
      target.toolCallId,
      target.body,
      context,
      now,
    ))
      ? request.json({ renewed: true })
      : request.json({ error: "not-issued" }, 409);
  });

  router.post(`${callRoute}/result`, async (request) => {
    const target = await addressed(
      request,
      browserCallResultBodySchema,
      ({ metadata }) => {
        const refusal = resultMetadataRefusal(metadata);
        return refusal === undefined
          ? undefined
          : request.json({ error: refusal }, 400);
      },
    );
    if ("response" in target) return target.response;
    const { canonicalInput, ...body } = target.body;
    return (await finishBrowserCall(
      target.harness,
      {
        ...body,
        conversationId,
        toolCallId: target.toolCallId,
        canonicalInput: canonicalInput as JsonObject,
      },
      context,
      now,
    )) === "settled"
      ? request.json({ settled: true })
      : request.json({ error: "not-issued" }, 409);
  });

  router.post(`${callRoute}/fail`, async (request) => {
    const target = await addressed(request, browserCallFailureBodySchema);
    if ("response" in target) return target.response;
    const { canonicalInput, ...body } = target.body;
    return (await failBrowserCall(
      target.harness,
      {
        ...body,
        conversationId,
        toolCallId: target.toolCallId,
        canonicalInput: canonicalInput as JsonObject,
      },
      context,
      now,
    )) === "failed"
      ? request.json({ failed: true })
      : request.json({ error: "not-issued" }, 409);
  });

  return router;
};
