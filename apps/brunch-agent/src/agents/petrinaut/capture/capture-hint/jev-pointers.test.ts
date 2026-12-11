import { describe, expect, test } from "vitest";

import {
  type AskJev,
  estimateJevTokens,
  type JevInput,
  JevFailure,
  jevRequests,
  readJevPointers,
} from "./jev-pointers.ts";

import type { KnownThing, OpenClaim } from "./known-things.ts";
import type { HintSpan } from "./render-hint.ts";

const span = (n: number, text: string, names: KnownThing[] = []): HintSpan => ({
  n,
  text,
  start: 0,
  end: text.length,
  marks: {
    quantities: [],
    times: [],
    hedges: [],
    negations: [],
    reported: [],
    question: false,
  },
  names,
});

const entity = (n: number, name = `Thing number ${n}`): KnownThing => ({
  id: `e${n}`,
  name,
  kind: "resource",
  source: "ledger",
});

const claim = (n: number): OpenClaim => ({
  id: `c${n}`,
  text: `How long does step ${n} take on a normal night shift, and does it vary with the season or the crew on duty?`,
  status: "open",
});

const clause =
  "then the pump at the booster station starts again when the level drops,";

const inputWith = ({
  spans,
  entities,
  claims,
}: {
  readonly spans: number;
  readonly entities: number;
  readonly claims: number;
}): JevInput => ({
  userText: Array.from({ length: spans }, () => clause).join(" "),
  spans: Array.from({ length: spans }, (_, index) => span(index + 1, clause)),
  precedingTurn: {
    previousUserMessage: "The reservoir overflowed three times this summer.",
    assistantMessage: "When does the pump start and stop?",
  },
  entities: Array.from({ length: entities }, (_, index) => entity(index + 1)),
  openClaims: Array.from({ length: claims }, (_, index) => claim(index + 1)),
});

/** Answers every question with the probability `answer` gives its name. */
const scripted =
  (answer: (name: string) => number): AskJev =>
  async ({ questions }) => ({
    answers: Object.fromEntries(
      Object.entries(questions).map(([name, question]) => {
        const p = answer(name);
        return [
          name,
          question.type === "score"
            ? {
                type: "score",
                score: 2 * p,
                confidence: 0.9,
                legend: {},
                probabilities: { "0": 1 - p, "1": p / 2, "2": p / 2 },
              }
            : { type: "noul", noul: p },
        ];
      }),
    ),
    inputTokens: 1000,
  });

const turn = () => new AbortController().signal;

describe("jevRequests", () => {
  test("an average message makes one request", () => {
    const input = inputWith({ spans: 11, entities: 20, claims: 3 });
    const requests = jevRequests(input);
    expect(requests).toHaveLength(1);
    const [request] = requests;
    expect(
      estimateJevTokens(request!.state, Object.entries(request!.questions)),
    ).toBeLessThan(48_000);
    // 9 message questions, 3 claims, 22 kinds, 11 cues, and per span: one
    // new-thing question, 22 kinds, 11 cues and 20 entities.
    expect(Object.keys(request!.questions)).toHaveLength(
      9 + 3 + 22 + 11 + 11 * (1 + 22 + 11 + 20),
    );
  });

  test("a long message late in a session is split by span, every part under 64k tokens by the estimate", () => {
    const input = inputWith({ spans: 26, entities: 58, claims: 24 });
    const requests = jevRequests(input);
    expect(requests.length).toBeGreaterThan(1);
    const estimates = requests.map(({ state, questions }) =>
      estimateJevTokens(state, Object.entries(questions)),
    );
    for (const estimate of estimates) expect(estimate).toBeLessThan(64_000);
    const asked = requests.flatMap(({ questions }) => Object.keys(questions));
    expect(new Set(asked).size).toBe(asked.length);
    expect(asked).toHaveLength(9 + 24 + 22 + 11 + 26 * (1 + 22 + 11 + 58));
    // Every part carries the whole state.
    for (const request of requests)
      expect(request.state).toEqual(requests[0]!.state);
  });

  test("the state holds the preceding turn, the message, its spans, the definitions, the entities and the open claims", () => {
    const [request] = jevRequests(
      inputWith({ spans: 2, entities: 1, claims: 1 }),
    );
    const { state } = request!;
    expect(state.previous_user_message).toBe(
      "The reservoir overflowed three times this summer.",
    );
    expect(state.assistant_message).toBe("When does the pump start and stop?");
    expect(state.spans).toEqual([clause, clause]);
    expect(Object.keys(state.kinds as object)).toHaveLength(22);
    expect(Object.keys(state.cues as object)).toHaveLength(11);
    expect(state.known_entities).toEqual({ e1: "Thing number 1 (resource)" });
    expect(state.open_claims).toEqual({ c1: `${claim(1).text} (open)` });
  });

  test("a message with no open claim asks none, and an opening message has no preceding turn", () => {
    const [request] = jevRequests({
      ...inputWith({ spans: 1, entities: 0, claims: 0 }),
      precedingTurn: { previousUserMessage: null, assistantMessage: null },
    });
    expect(
      Object.keys(request!.questions).filter((name) =>
        name.startsWith("claims."),
      ),
    ).toEqual([]);
    expect(request!.state.previous_user_message).toBeNull();
    expect(request!.state.assistant_message).toBeNull();
  });

  test("an entity a span already links by name is not asked about in that span", () => {
    const pump = entity(1, "Pump");
    const [request] = jevRequests({
      ...inputWith({ spans: 0, entities: 0, claims: 0 }),
      spans: [span(1, "the pump stops,", [pump]), span(2, "and it restarts.")],
      entities: [pump],
    });
    const entityQuestions = Object.keys(request!.questions).filter((name) =>
      name.startsWith("entities."),
    );
    expect(entityQuestions).toEqual(["entities.s2.e1"]);
  });
});

describe("readJevPointers", () => {
  const input: JevInput = {
    userText: "Level sat at 5.2 m, then the pump stopped.",
    spans: [
      span(1, "Level sat at 5.2 m,"),
      span(2, "then the pump stopped.", [entity(1, "Pump")]),
    ],
    precedingTurn: { previousUserMessage: null, assistantMessage: null },
    entities: [entity(1, "Pump"), entity(2, "Level reading")],
    openClaims: [claim(4), claim(5)],
  };

  test("keeps the answers at or over each set's cutoff, at most two kinds and two cues a span, and words them as pointers", async () => {
    const answers: Record<string, number> = {
      "message.msg.answers_pending_question": 0.9,
      "message.msg.contains_assertion": 0.64,
      "claims.msg.c4": 0.8,
      "claims.msg.c5": 0.74,
      "kinds.msg.resource": 0.85,
      "kinds.msg.metric": 0.95,
      "cues.msg.drifting_quantity": 0.8,
      "newThing.s1.new": 0.45,
      "spanKinds.s1.threshold": 0.6,
      "spanKinds.s1.metric": 0.7,
      "spanKinds.s1.signal": 0.55,
      "spanCues.s1.drifting_quantity": 0.9,
      "spanCues.s1.waiting": 0.49,
      "entities.s1.e2": 0.7,
      "entities.s2.e2": 0.69,
    };
    const result = await readJevPointers({
      ask: scripted((name) => answers[name] ?? 0.01),
      input,
      signal: turn(),
    });
    expect(result.pointers.message).toEqual([
      "may answer a question you asked",
      `may answer c4: ${claim(4).text}`,
      "the message may involve: metric (output), resource (system)",
      "the message may describe: a drifting quantity",
    ]);
    expect(result.pointers.spans).toEqual(
      new Map([
        [
          1,
          [
            "something not yet in the Ledger may be named here",
            "may involve: metric (output), threshold (output)",
            "may describe: a drifting quantity",
            "possibly e2 Level reading",
          ],
        ],
        [2, []],
      ]),
    );
    expect(result.requests).toBe(1);
    expect(result.inputTokens).toBe(1000);
  });

  test("an answer missing for a question fails the read as malformed", async () => {
    const ask: AskJev = async (request, signal) => {
      const reply = await scripted(() => 0.1)(request, signal);
      const answers = { ...(reply.answers as Record<string, unknown>) };
      delete answers["newThing.s1.new"];
      return { ...reply, answers };
    };
    await expect(
      readJevPointers({ ask, input, signal: turn() }),
    ).rejects.toEqual(new JevFailure("malformed"));
  });

  test("an answer of another type than its question fails the read as malformed", async () => {
    const ask: AskJev = async ({ questions }) => ({
      answers: Object.fromEntries(
        Object.keys(questions).map((name) => [
          name,
          { type: "noul", noul: 0.2 },
        ]),
      ),
      inputTokens: 10,
    });
    await expect(
      readJevPointers({ ask, input, signal: turn() }),
    ).rejects.toEqual(new JevFailure("malformed"));
  });

  test("a failing request fails the read with its reason", async () => {
    await expect(
      readJevPointers({
        ask: async () => {
          throw new JevFailure("http-500");
        },
        input,
        signal: turn(),
      }),
    ).rejects.toEqual(new JevFailure("http-500"));
  });
});
