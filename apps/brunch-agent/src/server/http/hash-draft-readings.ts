/**
 * The HASH draft-readings route's server side: one ephemeral model request
 * over an unsent draft, through the app's own Pi AI provider and its
 * credential lookup. It binds no conversation, starts no Flue submission and
 * writes no history, so a chat turn neither waits for it nor sees it. The
 * request and its answer are documented with their contract in
 * `@hashintel/brunch-agent`'s `hash/draft-readings`.
 *
 * Content policy: the draft goes to the model and nowhere else. Logs carry
 * durations, token counts and failure classes, never the draft, the answer or
 * the provider's error text.
 */
import { createModels } from "@earendil-works/pi-ai";
import * as v from "valibot";

import {
  hashDraftReadingsInputSchema,
  parseHashDraftReadings,
  type HashDraftReadings,
} from "@hashintel/brunch-agent";

import { logger } from "../logger.ts";

import type { Provider } from "@earendil-works/pi-ai";
import type { Handler, MiddlewareHandler } from "hono";

/** The model the pass runs on, fixed: no request chooses it. */
export const draftReadingsModel = {
  provider: "openai",
  id: "gpt-5.4-mini",
} as const;

/** Output ceiling for one pass; a readings answer is far shorter. */
export const draftReadingsMaxOutputTokens = 1_200;

/**
 * Passes each signed-in person may request per minute, in this process,
 * counted apart from chat turns. A pass fires once per typing pause.
 */
export const draftReadingsPerMinute = 30;

const windowMs = 60_000;

export const draftReadingsInstruction = `You read an unsent message that a person is still writing to Brunch, an assistant that helps them describe their work and build a simulation model of it. The person has paused typing; you may mark words for them to clarify before they send.

A mark interrupts the person, so most drafts should get none. Mark words only when all of these hold:
- Brunch, reading the draft, could not tell which of two or more meanings the person intends;
- the meanings would make Brunch build, change or record something different in the model;
- the person would recognise the question as theirs to answer, not as pedantry about ordinary wording.
Do not mark questions the person is asking Brunch, hedges and approximations the person chose on purpose ("about", "roughly", "usually"), or general vagueness.

For each mark give:
- "quote": the words exactly as they appear in the draft, copied character for character, as few words as make the ambiguity clear;
- "readings": two to four replacements for the quoted words, each stating one of the meanings plainly and short enough to read at a glance. Each must read grammatically in the draft in place of the quote: it substitutes for those words, it is not a sentence to add.

Return at most two. If nothing meets the bar, return an empty list. Never return positions, offsets, counts or ids.

Reply with JSON only, no prose and no code fence:
{"ambiguities":[{"quote":"...","readings":["...","..."]}]}`;

const noStore = { "Cache-Control": "no-store" } as const;

/**
 * Refuses a body that isn't declared JSON. A cross-origin page can send a
 * plain-text or form `POST` without a preflight, carrying the session cookie;
 * a JSON body always preflights, so HASH's origin list stops such a page
 * before the model is asked.
 */
export const requireJsonBody: MiddlewareHandler = async (context, next) => {
  const mediaType = context.req
    .header("content-type")
    ?.split(";")[0]
    ?.trim()
    .toLowerCase();
  if (mediaType !== "application/json")
    return context.json({ error: "unsupported media type" }, 415, noStore);
  await next();
};

export type DraftReadingsWindows = Map<
  string,
  { count: number; readonly resetsAt: number }
>;

/**
 * Counts each actor's passes in fixed one-minute windows, answering 429 past
 * {@link draftReadingsPerMinute}. Mounted after the session check, so a
 * refused request is never counted. The windows live in this process, as the
 * chat turn limit's do.
 */
export const draftReadingsLimit = ({
  windows = new Map(),
}: {
  readonly windows?: DraftReadingsWindows;
} = {}): MiddlewareHandler => {
  return async (context, next) => {
    const actorKey = context.get("hashSessionActorKey");
    const now = Date.now();
    let window = windows.get(actorKey);
    if (window === undefined || window.resetsAt <= now) {
      for (const [key, entry] of windows)
        if (entry.resetsAt <= now) windows.delete(key);
      window = { count: 0, resetsAt: now + windowMs };
      windows.set(actorKey, window);
    }
    if (window.count >= draftReadingsPerMinute) {
      context.header(
        "retry-after",
        String(Math.ceil((window.resetsAt - now) / 1000)),
      );
      return context.json({ error: "too many draft readings" }, 429, noStore);
    }
    window.count += 1;
    await next();
  };
};

type PassOutcome =
  | { readonly kind: "readings"; readonly readings: HashDraftReadings }
  | { readonly kind: "unavailable" }
  | { readonly kind: "cancelled" }
  | { readonly kind: "failed"; readonly reason: string };

const readingsFromText = (text: string): HashDraftReadings | undefined => {
  try {
    return parseHashDraftReadings(JSON.parse(text));
  } catch {
    return undefined;
  }
};

/**
 * Answers the readings of the request's draft. Expects the session actor
 * already resolved and the body declared JSON.
 */
export const draftReadingsHandler = ({
  providers,
}: {
  /** The app's registered providers, unwrapped: this pass is not a turn. */
  readonly providers: readonly Provider[];
}): Handler => {
  const models = createModels();
  for (const provider of providers) models.setProvider(provider);

  const pass = async (
    draft: string,
    signal: AbortSignal,
  ): Promise<PassOutcome> => {
    const model = models.getModel(
      draftReadingsModel.provider,
      draftReadingsModel.id,
    );
    if (!model) return { kind: "unavailable" };
    const auth = await models.getAuth(model).catch(() => undefined);
    if (!auth) return { kind: "unavailable" };
    const startedAt = performance.now();
    const message = await models.completeSimple(
      model,
      {
        systemPrompt: draftReadingsInstruction,
        messages: [
          {
            role: "user",
            content: `<draft>\n${draft}\n</draft>`,
            timestamp: Date.now(),
          },
        ],
      },
      // No reasoning level: Pi asks the model for its "off" effort.
      { maxTokens: draftReadingsMaxOutputTokens, signal },
    );
    const durationMs = Math.round(performance.now() - startedAt);
    const fields = {
      provider: model.provider,
      model: model.id,
      stopReason: message.stopReason,
      durationMs,
      inputTokens: message.usage.input,
      outputTokens: message.usage.output,
    };
    // The caller left (a newer pause, a sent message): not a failure.
    if (signal.aborted || message.stopReason === "aborted") {
      logger.info("[brunch] draft readings cancelled", fields);
      return { kind: "cancelled" };
    }
    if (message.stopReason !== "stop") {
      logger.warn("[brunch] draft readings failed", {
        ...fields,
        reason: "provider",
      });
      return { kind: "failed", reason: "provider" };
    }
    const readings = readingsFromText(
      message.content
        .flatMap((part) => (part.type === "text" ? [part.text] : []))
        .join(""),
    );
    if (readings === undefined) {
      logger.warn("[brunch] draft readings failed", {
        ...fields,
        reason: "unreadable-answer",
      });
      return { kind: "failed", reason: "unreadable-answer" };
    }
    logger.info("[brunch] draft readings answered", {
      ...fields,
      marks: readings.ambiguities.length,
    });
    return { kind: "readings", readings };
  };

  return async (context) => {
    const body: unknown = await context.req.json().catch(() => undefined);
    const input = v.safeParse(hashDraftReadingsInputSchema, body);
    if (!input.success)
      return context.json({ error: "invalid draft" }, 400, noStore);
    let outcome: PassOutcome;
    try {
      outcome = await pass(input.output.draft, context.req.raw.signal);
    } catch (error) {
      if (context.req.raw.signal.aborted) {
        logger.info("[brunch] draft readings cancelled", {
          error: error instanceof Error ? error.name : "unknown",
        });
        outcome = { kind: "cancelled" };
      } else {
        logger.warn("[brunch] draft readings failed", {
          reason: "thrown",
          error: error instanceof Error ? error.name : "unknown",
        });
        outcome = { kind: "failed", reason: "thrown" };
      }
    }
    switch (outcome.kind) {
      case "readings":
        return context.json(outcome.readings, 200, noStore);
      case "unavailable":
        logger.warn("[brunch] draft readings model unavailable", {
          provider: draftReadingsModel.provider,
          model: draftReadingsModel.id,
        });
        return context.json(
          { error: "draft readings unavailable" },
          503,
          noStore,
        );
      // Nobody reads a cancelled request's answer; it stays a non-result.
      case "cancelled":
      case "failed":
        return context.json({ error: "draft readings failed" }, 502, noStore);
    }
  };
};
