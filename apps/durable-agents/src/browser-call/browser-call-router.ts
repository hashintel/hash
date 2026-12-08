/**
 * The browser half of a waiting browser call over HTTP, after Brunch's
 * `apps/brunch-agent/src/server/http/browser-calls.ts`, under the owner's
 * claim rule. Mounted where the server serves a conversation's agent:
 *
 * - `POST <id>/browser-calls/<callId>` claims, with
 *   `browserCallClaimBodySchema` and a claimant of at most 256 characters; a
 *   claim for a call not yet issued waits up to `issueWaitMs` for its issue
 *   commit before answering 404, and is refused with 429 and `Retry-After`
 *   while `maxIssueWaits` of its conversation's claims are waiting;
 * - `POST …/start` says the holder is executing it, with the lease body;
 * - `POST …/lease`, `…/result` and `…/fail` take the library's bodies. A
 *   result whose `metadata.documentRevision` is not the editor's revisions
 *   (`resultMetadataRefusal`) is refused with 400 before any storage is read.
 *   An outcome's proof (capability, binding, tool and the issued input it
 *   echoes) is checked against the call's committed record before its
 *   result is walked, and a 409 answers one that does not hold it; a
 *   result's `output` and `metadata` are then walked within
 *   `outcomeJsonBounds`, and refused with 413 beyond them, before the
 *   library's schema checks them. The commit checks the whole claim again;
 * - `GET <id>/browser-calls` reads every call's committed record, without its
 *   capability, with its expiry and whether a browser may still act on it:
 *   what a panel replays after a reload;
 * - `POST <id>/browser-calls/hand-edits` admits a panel's hand-edit report,
 *   with `handEditReportBodySchema`, as a stored note the model reads
 *   (`reportHandEdit`); a report `handEditRefusal` refuses is refused with
 *   400 before any storage is read, a wrong binding with 409, and a new
 *   report while `maxUnreadHandEditReports` are unread with 429. It answers
 *   with the note's submission and is never streamed.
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

/**
 * How deep a result's `output` and `metadata` may nest before the library's
 * schema walks them recursively: that walk overflows the stack at a few
 * thousand levels, and the results the browser returns nest far less. A
 * result's size is the request body limit's to bound, not this one's: a wide
 * net's read-back after an edit is a result the call must still record.
 */
export const outcomeJsonBounds = {
  maxDepth: 64,
} as const;

/** Whether `values` nest at most `maxDepth` deep, walked without recursion. */
const withinJsonBounds = (
  values: readonly unknown[],
  { maxDepth }: typeof outcomeJsonBounds,
): boolean => {
  const pending = values.map((value) => ({ value, depth: 1 }));
  for (let next = pending.pop(); next !== undefined; next = pending.pop()) {
    const { value, depth } = next;
    if (depth > maxDepth) return false;
    if (typeof value !== "object" || value === null) continue;
    for (const child of Array.isArray(value)
      ? (value as readonly unknown[])
      : Object.values(value))
      pending.push({ value: child, depth: depth + 1 });
  }
  return true;
};

/** `value` as JSON text, or `undefined` for one too deep to serialize. */
const jsonText = (value: unknown): string | undefined => {
  try {
    return JSON.stringify(value);
  } catch {
    return undefined;
  }
};

/** A result's body as far as is checked before its claim: its JSON is not walked yet. */
const browserCallResultWireSchema = v.object({
  ...browserCallLeaseBodySchema.entries,
  toolName: v.string(),
  canonicalInput: v.unknown(),
  output: v.unknown(),
  metadata: v.optional(v.unknown()),
});

/** The schemas an outcome's body is checked with before its claim. */
type OutcomeWireSchema =
  | typeof browserCallResultWireSchema
  | typeof browserCallFailureBodySchema;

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

/** The most claims of one conversation waiting at once for their calls' issue commits. */
export const maxIssueWaits = 8;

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
  /** The claims waiting for an issue commit, per conversation's Harness. */
  const issueWaits = new Map<Harness, number>();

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

  /**
   * Whether an outcome's proof names its call's committed record: the claim's
   * capability and binding, its tool, and the input the call was issued
   * with. Read before a result is walked and before the outcome's commit, so
   * the input the commit compares again is no larger than the one the server
   * issued.
   */
  const provesClaim = async (
    harness: Harness,
    toolCallId: string,
    {
      capability,
      binding,
      toolName,
      canonicalInput,
    }: Pick<BrowserCallRecord, "capability" | "binding" | "toolName"> & {
      readonly canonicalInput: unknown;
    },
  ) => {
    const record = (
      await harness.snapshot(BrowserCallsDoc, conversationId, context)
    )?.calls[toolCallId];
    return (
      record !== undefined &&
      record.capability === capability &&
      record.binding === binding &&
      record.toolName === toolName &&
      jsonText(canonicalInput) === JSON.stringify(record.input)
    );
  };

  /**
   * The outcome a request addresses, once `refuse`, if given, found nothing
   * to refuse in its wire body, its proof holds its call's claim and a
   * result's JSON is within `outcomeJsonBounds`, parsed with `schema`; else
   * the response that refuses it.
   */
  const claimedOutcome = async <Schema extends v.GenericSchema>(
    request: Context,
    wireSchema: OutcomeWireSchema,
    schema: Schema,
    refuse?: (body: v.InferOutput<OutcomeWireSchema>) => Response | undefined,
  ) => {
    const target = await addressed(request, wireSchema, refuse);
    if ("response" in target) return { response: target.response };
    const { body } = target;
    if (!(await provesClaim(target.harness, target.toolCallId, body)))
      return { response: request.json({ error: "not-issued" }, 409) };
    if (
      "output" in body &&
      !withinJsonBounds([body.output, body.metadata], outcomeJsonBounds)
    )
      return { response: request.json({ error: "too-large" }, 413) };
    const parsed = v.safeParse(schema, body);
    if (!parsed.success)
      return { response: request.json({ error: "invalid-body" }, 400) };
    const outcome: v.InferOutput<Schema> = parsed.output;
    return {
      harness: target.harness,
      toolCallId: target.toolCallId,
      body: outcome,
    };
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
      if (outcome.status === "too-many-unread")
        return request.json({ error: outcome.status }, 429);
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
      const { harness } = target;
      const waiting = issueWaits.get(harness) ?? 0;
      if (waiting >= maxIssueWaits) {
        // A wait ends within `issueWaitMs`, freeing its place.
        request.header("Retry-After", String(Math.ceil(issueWaitMs / 1_000)));
        return request.json({ error: "too-many-waits" }, 429);
      }
      issueWaits.set(harness, waiting + 1);
      try {
        await waitForIssue(
          harness,
          conversationId,
          target.toolCallId,
          Date.now() + issueWaitMs,
          signal,
        );
      } finally {
        const left = (issueWaits.get(harness) ?? 1) - 1;
        if (left > 0) issueWaits.set(harness, left);
        else issueWaits.delete(harness);
      }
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
    const target = await claimedOutcome(
      request,
      browserCallResultWireSchema,
      browserCallResultBodySchema,
      (body) => {
        const refusal =
          "metadata" in body ? resultMetadataRefusal(body.metadata) : undefined;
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
    const target = await claimedOutcome(
      request,
      browserCallFailureBodySchema,
      browserCallFailureBodySchema,
    );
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
