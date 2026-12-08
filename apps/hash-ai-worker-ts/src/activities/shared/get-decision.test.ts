import { randomUUID } from "node:crypto";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { logger } from "./activity-logger.js";
import { getDecision } from "./get-decision.js";

import type { ChoiceQuestion } from "./get-decision/types.js";

vi.mock("./activity-logger.js", () => ({
  logger: { info: vi.fn(), warn: vi.fn() },
}));

const question: ChoiceQuestion = {
  instructions: "Which category does this text belong in?",
  options: [
    { value: "Person", description: "Someone's own address" },
    { value: "Organisation" },
    { value: "Other" },
  ],
};

const input = "ada@example.edu";

const actorId = "00000000-0000-4000-8000-000000000001";

const choiceAnswer = (
  choice: string,
  probabilities: [string, number][],
  confidence = 0.99,
) => ({
  type: "choice",
  name: "question",
  choice,
  /* OpenAI lists them in its own order, and its confidence is ignored for HASH's own. */
  probabilities: probabilities.map(([value, probability]) => ({
    value,
    probability,
  })),
  confidence,
});

/** Stands in for the API key. Generated, as Semgrep reports a fixed value given to `stubEnv` as a hardcoded key. */
const placeholderKey = randomUUID();

const respondWith = (
  status: number,
  body: unknown,
  headers?: Record<string, string>,
) => {
  const fetchMock = vi.fn<typeof fetch>().mockResolvedValue(
    new Response(typeof body === "string" ? body : JSON.stringify(body), {
      status,
      headers,
    }),
  );
  vi.stubGlobal("fetch", fetchMock);
  return fetchMock;
};

const decision = (answer: object) => ({
  model: "gpt-6-luna",
  answers: [answer],
  usage: { input_tokens: 57, output_tokens: 0 },
});

describe("getDecision", () => {
  beforeEach(() => {
    vi.stubEnv("OPENAI_API_KEY", placeholderKey);
    /* Empty, as the OpenAI client reads it, means the public API. */
    vi.stubEnv("OPENAI_BASE_URL", "");
    vi.mocked(logger.info).mockReset();
    vi.mocked(logger.warn).mockReset();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it("asks OpenAI's Decisions API a choice question, with the options as given", async () => {
    const fetchMock = respondWith(
      200,
      decision(
        choiceAnswer("Organisation", [
          ["Other", 0.1],
          ["Organisation", 0.7],
          ["Person", 0.2],
        ]),
      ),
    );

    await getDecision({ input, question, actorId });

    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe("https://api.openai.com/v1/decisions");
    expect(init?.headers).toMatchObject({
      Authorization: `Bearer ${placeholderKey}`,
    });
    expect(init?.redirect).toBe("error");
    expect(JSON.parse(init?.body as string)).toEqual({
      model: "gpt-6-luna",
      input,
      questions: [
        {
          type: "choice",
          name: "question",
          instructions: question.instructions,
          choices: [
            { value: "Person", description: "Someone's own address" },
            { value: "Organisation" },
            { value: "Other" },
          ],
        },
      ],
      prompt_cache_options: { mode: "explicit" },
      safety_identifier:
        "7fabeb1edfc711d73a2b2fa97cf7cc1f495294d7450ca994bcb6de0983ba62c2",
    });
  });

  it("sends the question to the Decisions endpoint under a configured OPENAI_BASE_URL", async () => {
    vi.stubEnv("OPENAI_BASE_URL", " https://gateway.example.com/openai/v1/ ");
    vi.stubEnv("OPENAI_ORG_ID", "org-example");
    vi.stubEnv("OPENAI_PROJECT_ID", "proj-example");
    const fetchMock = respondWith(
      200,
      decision(choiceAnswer("Person", [["Person", 1]])),
    );

    await getDecision({ input, question, actorId });

    expect(fetchMock.mock.calls[0]![0]).toBe(
      "https://gateway.example.com/openai/v1/decisions",
    );
    expect(fetchMock.mock.calls[0]![1]?.headers).toMatchObject({
      "OpenAI-Organization": "org-example",
      "OpenAI-Project": "proj-example",
    });
  });

  it("rejects a plaintext gateway before sending the request", async () => {
    vi.stubEnv("OPENAI_BASE_URL", "http://gateway.example.com/v1");
    const fetchMock = respondWith(200, {});
    await expect(
      getDecision({ input, question, actorId }),
    ).resolves.toMatchObject({
      status: "error",
      message: "OPENAI_BASE_URL must use HTTPS.",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("rejects a gateway query before fetch can trace it", async () => {
    vi.stubEnv(
      "OPENAI_BASE_URL",
      "https://gateway.example.com/v1?route=private",
    );
    const fetchMock = respondWith(200, {});
    await expect(
      getDecision({ input, question, actorId }),
    ).resolves.toMatchObject({
      status: "error",
      message: "OPENAI_BASE_URL must not contain a query string.",
    });
    expect(fetchMock).not.toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toContain(
      "route=private",
    );
  });

  it("returns the choice, each option's probability in the question's order, and how far the choice is ahead of the next option as its confidence", async () => {
    respondWith(
      200,
      decision(
        choiceAnswer("Organisation", [
          ["Other", 0.1],
          ["Organisation", 0.7],
          ["Person", 0.2],
        ]),
      ),
    );

    const answer = await getDecision({ input, question, actorId });

    expect(answer).toEqual({
      status: "ok",
      choice: "Organisation",
      probabilities: [
        { value: "Person", probability: 0.2 },
        { value: "Organisation", probability: 0.7 },
        { value: "Other", probability: 0.1 },
      ],
      /* 0.7 − 0.2, which is 0.49999999999999994 before it's rounded. */
      confidence: 0.5,
    });
  });

  it.each([
    { name: "is certain", probabilities: [1, 0, 0], confidence: 1 },
    {
      name: "is just ahead of another, however unlikely the rest",
      probabilities: [0.51, 0.49, 0],
      confidence: 0.02,
    },
    {
      name: "is as likely as another",
      probabilities: [0.4, 0.4, 0.2],
      confidence: 0,
    },
    {
      name: "is less likely than another",
      probabilities: [0.4, 0.5, 0.1],
      confidence: 0,
    },
  ])(
    "gives a confidence of $confidence for a choice that $name",
    async ({ probabilities: [person, organisation, other], confidence }) => {
      respondWith(
        200,
        decision(
          choiceAnswer("Person", [
            ["Person", person!],
            ["Organisation", organisation!],
            ["Other", other!],
          ]),
        ),
      );

      expect(await getDecision({ input, question, actorId })).toMatchObject({
        status: "ok",
        confidence,
      });
    },
  );

  it("returns a refusal", async () => {
    respondWith(200, decision({ type: "refusal", name: "question" }));

    expect(await getDecision({ input, question, actorId })).toEqual({
      status: "refusal",
    });
  });

  it("rejects a choice that differs from every option, even only in case", async () => {
    respondWith(
      200,
      decision(
        choiceAnswer("organisation", [
          ["organisation", 0.9],
          ["Person", 0.05],
          ["Other", 0.05],
        ]),
      ),
    );

    expect(await getDecision({ input, question, actorId })).toEqual({
      status: "error",
      message: "The model's choice isn't one of the options.",
    });
  });

  it("rejects a response whose probabilities omit the chosen option", async () => {
    respondWith(
      200,
      decision(
        choiceAnswer("Organisation", [
          ["Person", 0.2],
          ["Other", 0.1],
        ]),
      ),
    );

    expect(await getDecision({ input, question, actorId })).toEqual({
      status: "error",
      message: "The model gave no probability for its choice.",
    });
  });

  it("returns a terminal error for missing or malformed configuration", async () => {
    const fetchMock = respondWith(200, {});
    vi.stubEnv("OPENAI_API_KEY", "");
    expect(await getDecision({ input, question, actorId })).toMatchObject({
      status: "error",
    });
    vi.stubEnv("OPENAI_API_KEY", placeholderKey);
    vi.stubEnv("OPENAI_BASE_URL", "private-invalid-url");
    expect(await getDecision({ input, question, actorId })).toEqual({
      status: "error",
      message: "OPENAI_BASE_URL must be a valid URL.",
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([400, 503])(
    "does not echo private identifiers from a %i error body or request ID",
    async (status) => {
      const subject = "Example-Company";
      respondWith(
        status,
        { error: { code: subject, type: subject, message: subject } },
        { "x-request-id": subject },
      );
      const result = getDecision({ input: subject, question, actorId });
      if (status === 400) {
        await expect(result).resolves.toEqual({
          status: "error",
          message: "OpenAI's Decisions API responded 400.",
        });
      } else {
        await expect(result).rejects.toThrow(
          "OpenAI's Decisions API responded 503.",
        );
      }
      expect(
        JSON.stringify([
          vi.mocked(logger.warn).mock.calls,
          vi.mocked(logger.info).mock.calls,
        ]),
      ).not.toContain(subject);
    },
  );

  it.each([
    [
      ["Person", 1],
      ["Organisation", -0.1],
      ["Other", 0.1],
    ],
    [
      ["Person", 2],
      ["Organisation", 0.2],
      ["Other", 0.1],
    ],
    [
      ["Person", 0.7],
      ["Person", 0.9],
      ["Organisation", 0.2],
      ["Other", 0.1],
    ],
    [
      ["Person", 0.7],
      ["Other", 0.1],
    ],
    [
      ["Person", 0.7],
      ["Organisation", 0.2],
      ["Unknown", 0.1],
    ],
  ] satisfies [string, number][][])(
    "rejects an invalid probability distribution %j",
    async (...probabilities) => {
      respondWith(200, decision(choiceAnswer("Person", probabilities)));
      expect(await getDecision({ input, question, actorId })).toMatchObject({
        status: "error",
      });
    },
  );

  it("rejects JSON probabilities that overflow to infinity", async () => {
    respondWith(
      200,
      '{"answers":[{"type":"choice","choice":"Person","probabilities":[{"value":"Person","probability":1e400},{"value":"Organisation","probability":0.2},{"value":"Other","probability":0.1}]}]}',
    );
    expect(await getDecision({ input, question, actorId })).toMatchObject({
      status: "error",
    });
  });

  it("returns only the status for a request OpenAI rejects", async () => {
    respondWith(
      400,
      {
        error: {
          message: `Invalid value: '${input}'.`,
          type: "invalid_request_error",
          code: "invalid_value",
        },
      },
      { "x-request-id": "req_123" },
    );

    expect(await getDecision({ input, question, actorId })).toEqual({
      status: "error",
      message: "OpenAI's Decisions API responded 400.",
    });
  });

  it("omits the error type as well as its code", async () => {
    respondWith(401, {
      error: { code: `key for ${input}`, type: "invalid_request_error" },
    });

    expect(await getDecision({ input, question, actorId })).toEqual({
      status: "error",
      message: "OpenAI's Decisions API responded 401.",
    });
  });

  it.each([408, 429, 500])(
    "throws for a %i response, so that the step is retried, and logs the failed call without its input",
    async (status) => {
      respondWith(status, `Try again later: ${input}`);

      await expect(getDecision({ input, question, actorId })).rejects.toThrow(
        `OpenAI's Decisions API responded ${status}.`,
      );

      expect(logger.warn).toHaveBeenCalledTimes(1);
      expect(logger.warn).toHaveBeenCalledWith(
        "Decision model call failed",
        expect.objectContaining({ model: "gpt-6-luna" }),
      );
      expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toContain(
        input,
      );
    },
  );

  it.each([200, 503])(
    "cancels a %i body once it exceeds 1 MiB",
    async (status) => {
      const chunk = new TextEncoder().encode("é".repeat(256 * 1024));
      let remaining = 4;
      const cancel = vi.fn();
      const body = new ReadableStream<Uint8Array>({
        pull(controller) {
          if (remaining-- > 0) {
            controller.enqueue(chunk);
          } else {
            controller.close();
          }
        },
        cancel,
      });
      vi.stubGlobal(
        "fetch",
        vi.fn<typeof fetch>().mockResolvedValue(new Response(body, { status })),
      );

      const result = getDecision({ input, question, actorId });
      if (status === 200) {
        await expect(result).resolves.toMatchObject({ status: "error" });
      } else {
        await expect(result).rejects.toThrow(
          "OpenAI's Decisions API responded 503.",
        );
      }
      expect(cancel).toHaveBeenCalledOnce();
    },
  );

  it("accepts a decision body exactly 1 MiB long", async () => {
    respondWith(
      200,
      JSON.stringify(decision({ type: "refusal" })).padEnd(1024 * 1024),
    );
    await expect(getDecision({ input, question, actorId })).resolves.toEqual({
      status: "refusal",
    });
  });

  it("returns an error for a response without a choice answer", async () => {
    respondWith(200, decision({ type: "predicate", probability: 0.4 }));

    expect(await getDecision({ input, question, actorId })).toMatchObject({
      status: "error",
    });
  });

  it("returns an error for a non-JSON 200 response without retrying or logging its body", async () => {
    respondWith(200, `<html>${input}</html>`);

    expect(await getDecision({ input, question, actorId })).toEqual({
      status: "error",
      message: "OpenAI's Decisions API returned no choice answer.",
    });
    expect(logger.warn).not.toHaveBeenCalled();
    expect(JSON.stringify(vi.mocked(logger.info).mock.calls)).not.toContain(
      input,
    );
  });

  it("throws without the API key, in the error or the log, when the key isn't a valid header value", async () => {
    /* Not stubbed: `fetch` rejects a header value with a line break before sending anything, and quotes it. */
    const invalidKey = `${placeholderKey}\n${placeholderKey}`;
    vi.stubEnv("OPENAI_API_KEY", invalidKey);

    const { message, cause } = await getDecision({
      input,
      question,
      actorId,
    }).then(
      () => new Error("The call didn't throw."),
      (thrown: Error) => thrown,
    );

    expect(message).toBe("Couldn't reach OpenAI's Decisions API.");
    expect(cause).toBeUndefined();
    expect(logger.warn).toHaveBeenCalledWith(
      "Decision model call failed",
      expect.objectContaining({ errorName: "TypeError" }),
    );
    expect(JSON.stringify(vi.mocked(logger.warn).mock.calls)).not.toContain(
      placeholderKey,
    );
  });

  it("throws when a 200 response's body can't be read, so that the step is retried", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn<typeof fetch>().mockResolvedValue(
        new Response(
          new ReadableStream({
            start: (controller) =>
              controller.error(new TypeError("terminated")),
          }),
        ),
      ),
    );

    await expect(getDecision({ input, question, actorId })).rejects.toThrow(
      "Couldn't reach OpenAI's Decisions API.",
    );
  });

  it("logs the model, latency and tokens of a call, but not its input", async () => {
    respondWith(
      200,
      decision(
        choiceAnswer("Person", [
          ["Person", 0.8],
          ["Organisation", 0.1],
          ["Other", 0.1],
        ]),
      ),
    );

    await getDecision({ input, question, actorId });

    expect(logger.info).toHaveBeenCalledTimes(1);
    const [, meta] = vi.mocked(logger.info).mock.calls[0]!;
    expect(meta).toEqual({
      model: "gpt-6-luna",
      status: "ok",
      latencyMs: expect.any(Number) as number,
      inputTokens: 57,
      outputTokens: 0,
    });
    expect(JSON.stringify(vi.mocked(logger.info).mock.calls)).not.toContain(
      input,
    );
  });

  it("leaves token counts undefined in logs when the response omits usage", async () => {
    respondWith(200, {
      model: "gpt-6-luna",
      answers: [
        choiceAnswer("Person", [
          ["Person", 0.8],
          ["Organisation", 0.1],
          ["Other", 0.1],
        ]),
      ],
    });

    await getDecision({ input, question, actorId });

    const [, meta] = vi.mocked(logger.info).mock.calls[0]!;
    expect(meta).toEqual({
      model: "gpt-6-luna",
      status: "ok",
      latencyMs: expect.any(Number) as number,
      inputTokens: undefined,
      outputTokens: undefined,
    });
  });

  it("logs the requested model even when the response echoes an identifier-shaped input", async () => {
    const subject = "Example-Company";
    respondWith(200, {
      ...decision(choiceAnswer("Person", [["Person", 1]])),
      model: subject,
    });

    await getDecision({ input: subject, question, actorId });

    expect(vi.mocked(logger.info).mock.calls[0]![1]).toMatchObject({
      model: "gpt-6-luna",
    });
    expect(JSON.stringify(vi.mocked(logger.info).mock.calls)).not.toContain(
      subject,
    );
  });
});
