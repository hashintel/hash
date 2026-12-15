import type { MiddlewareHandler } from "hono";

/** Streams following one conversation's turns at once. */
export const maxFollowersPerConversation = 8;

/** Streams one actor may have following turns at once, across conversations. */
export const maxFollowersPerActor = 16;

/** The `Retry-After` of a refused follower: a stream frees its place when the turn ends or its client leaves. */
const followerRetryAfterSeconds = 5;

/** How many followers each conversation and each actor has open. */
export type FollowerCounts = {
  readonly conversations: Map<string, number>;
  readonly actors: Map<string, number>;
};

const increment = (counts: Map<string, number>, key: string) =>
  counts.set(key, (counts.get(key) ?? 0) + 1);

const decrement = (counts: Map<string, number>, key: string) => {
  const left = (counts.get(key) ?? 1) - 1;
  if (left > 0) counts.set(key, left);
  else counts.delete(key);
};

/**
 * `body`, calling `release` once it ends, fails or is cancelled.
 */
const releasedAtEnd = (
  body: ReadableStream<Uint8Array>,
  release: () => void,
): ReadableStream<Uint8Array> => {
  const reader = body.getReader();
  return new ReadableStream({
    pull: async (controller) => {
      try {
        const { done, value } = await reader.read();
        if (done) {
          release();
          controller.close();
        } else controller.enqueue(value);
      } catch (error) {
        release();
        controller.error(error);
      }
    },
    cancel: async (reason) => {
      release();
      await reader.cancel(reason);
    },
  });
};

/**
 * Bounds the streams following a conversation's turns: at most
 * `maxFollowersPerConversation` for the conversation the route's `:id`
 * names, and `maxFollowersPerActor` for the session's actor, at once. One
 * beyond either is refused with 429 `too many streams` and `Retry-After`
 * before the route runs, so before it watches the turn. A request holds its
 * place until its event stream ends, fails or is cancelled, or its client
 * leaves; any other response frees it at once.
 *
 * Mount it after the session and ownership checks, so a refused request is
 * never counted.
 */
export const streamFollowerLimit = ({
  counts = { conversations: new Map(), actors: new Map() },
}: {
  readonly counts?: FollowerCounts;
} = {}): MiddlewareHandler => {
  return async (context, next) => {
    const conversation = context.req.param("id") ?? "";
    const actor = context.get("hashSessionActorKey");
    if (
      (counts.conversations.get(conversation) ?? 0) >=
        maxFollowersPerConversation ||
      (counts.actors.get(actor) ?? 0) >= maxFollowersPerActor
    ) {
      context.header("Retry-After", String(followerRetryAfterSeconds));
      return context.json({ error: "too many streams" }, 429);
    }
    increment(counts.conversations, conversation);
    increment(counts.actors, actor);
    let held = true;
    const { signal } = context.req.raw;
    const release = () => {
      if (!held) return;
      held = false;
      signal.removeEventListener("abort", release);
      decrement(counts.conversations, conversation);
      decrement(counts.actors, actor);
    };
    signal.addEventListener("abort", release, { once: true });
    try {
      await next();
    } catch (error) {
      release();
      throw error;
    }
    const { body } = context.res;
    // An idle conversation's 204, or a refusal, follows nothing.
    if (
      body === null ||
      context.res.headers
        .get("content-type")
        ?.startsWith("text/event-stream") !== true
    ) {
      release();
      return undefined;
    }
    // Hono's middleware replaces a response by assigning it.
    // eslint-disable-next-line no-param-reassign
    context.res = new Response(releasedAtEnd(body, release), context.res);
    return undefined;
  };
};
