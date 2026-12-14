import * as v from "valibot";

import {
  type JevInput,
  type JevPointers,
  jevState,
  questionSets,
  readPointers,
} from "./jev-pointers/question-sets.ts";
import {
  estimateTokens,
  type JevRequest,
  jevRequestTokenLimit,
  splitRequests,
} from "./jev-pointers/split-requests.ts";
import {
  captureHintMaxJevRequests,
  captureHintMaxJevTokens,
} from "./limits.ts";

export type { JevInput, JevPointers } from "./jev-pointers/question-sets.ts";
export type { JevRequest } from "./jev-pointers/split-requests.ts";
export { estimateTokens as estimateJevTokens } from "./jev-pointers/split-requests.ts";

/** What one request to Jev returned: its answers, unchecked, and its usage. */
export interface JevReply {
  readonly answers: unknown;
  readonly inputTokens: number | null;
}

/** Sends one request to Jev. */
export type AskJev = (
  request: JevRequest,
  signal: AbortSignal,
) => Promise<JevReply>;

/**
 * Why Jev gave no pointers: `missing-key`, `timeout`, `aborted`,
 * `http-<status>`, `connection`, `malformed`, `over-budget` (the requests
 * were past the hint's budgets, so none was sent) or `error`. `details`
 * holds what the hint records beside the reason.
 */
export class JevFailure extends Error {
  readonly reason: string;
  readonly details: Readonly<Record<string, string>>;

  constructor(
    reason: string,
    options?: ErrorOptions & {
      readonly details?: Readonly<Record<string, string>>;
    },
  ) {
    super(`Jev gave no pointers: ${reason}.`, options);
    this.name = "JevFailure";
    this.reason = reason;
    this.details = options?.details ?? {};
  }
}

export const jevFailureReason = (error: unknown): string =>
  error instanceof JevFailure ? error.reason : "error";

const answersSchema = v.record(
  v.string(),
  v.variant("type", [
    v.looseObject({
      type: v.literal("noul"),
      noul: v.pipe(v.number(), v.minValue(0), v.maxValue(1)),
    }),
    v.looseObject({
      type: v.literal("score"),
      probabilities: v.looseObject({
        "0": v.pipe(v.number(), v.minValue(0), v.maxValue(1)),
      }),
    }),
  ]),
);

/**
 * The probability of yes, or for a Score of anything above its first level
 * ("not involved"), for every question the request asked. An answer that is
 * missing, or of another type than its question, fails the whole read.
 */
const probabilitiesOf = (
  request: JevRequest,
  reply: JevReply,
): [string, number][] => {
  const parsed = v.safeParse(answersSchema, reply.answers);
  if (!parsed.success) throw new JevFailure("malformed");
  return Object.entries(request.questions).map(([name, question]) => {
    const answer = parsed.output[name];
    if (answer?.type !== question.type) throw new JevFailure("malformed");
    return [
      name,
      answer.type === "noul" ? answer.noul : 1 - answer.probabilities["0"],
    ];
  });
};

/** What Jev said, and what it took. */
export interface JevResult {
  readonly pointers: JevPointers;
  readonly requests: number;
  readonly ms: number;
  /** Input tokens over every request, or `null` when Jev did not say. */
  readonly inputTokens: number | null;
}

/** The requests for `input`: one, unless it would be too large. */
export const jevRequests = (input: JevInput): JevRequest[] => {
  const sets = Object.values(questionSets);
  return splitRequests({
    state: jevState(input),
    messageQuestions: sets.flatMap((set) =>
      set.scope === "message" ? set.ask(input) : [],
    ),
    spanQuestions: input.spans.map((span) =>
      sets.flatMap((set) => (set.scope === "span" ? set.ask(input, span) : [])),
    ),
  });
};

/**
 * Ask Jev every question set about the message, in parallel when the
 * questions are split, and read its answers back into pointers. Throws a
 * {@link JevFailure} when any request fails or any answer is malformed, and
 * sends nothing when the requests are more than
 * {@link captureHintMaxJevRequests}, estimate more than
 * {@link captureHintMaxJevTokens} tokens in all, or any one is over what Jev
 * accepts.
 */
export const readJevPointers = async ({
  ask,
  input,
  signal,
}: {
  readonly ask: AskJev;
  readonly input: JevInput;
  readonly signal: AbortSignal;
}): Promise<JevResult> => {
  const requests = jevRequests(input);
  const estimates = requests.map(({ state, questions }) =>
    estimateTokens(state, Object.entries(questions)),
  );
  const totalTokens = estimates.reduce((sum, count) => sum + count, 0);
  if (
    requests.length > captureHintMaxJevRequests ||
    totalTokens > captureHintMaxJevTokens ||
    estimates.some((count) => count > jevRequestTokenLimit)
  )
    throw new JevFailure("over-budget", {
      details: {
        "jev-planned-requests": String(requests.length),
        "jev-planned-tokens": String(totalTokens),
      },
    });
  const started = performance.now();
  const answered = await Promise.all(
    requests.map(async (request) => ({
      request,
      reply: await ask(request, signal),
    })),
  );
  const ms = Math.round(performance.now() - started);
  const probabilities = new Map(
    answered.flatMap(({ request, reply }) => probabilitiesOf(request, reply)),
  );
  const tokens = answered.map(({ reply }) => reply.inputTokens);
  return {
    pointers: readPointers(input, (name) => {
      const probability = probabilities.get(name);
      if (probability === undefined) throw new JevFailure("malformed");
      return probability;
    }),
    requests: requests.length,
    ms,
    inputTokens: tokens.some((count) => count === null)
      ? null
      : tokens.reduce<number>((sum, count) => sum + (count ?? 0), 0),
  };
};
