/**
 * Who writes an expression from a request in words, as the field is given
 * it, and the one this prototype has: Claude, reached from the page with a
 * key of the Anthropic API.
 */
import type {
  AssistReply,
  ExpressionModelCall,
} from "@hashintel/petrinaut-core";

/**
 * What the field asks to write an expression. Where it is not ready the
 * field still offers to ask, and says what is missing.
 */
export type ExpressionAssistant =
  | { ready: true; call: ExpressionModelCall<AbortSignal> }
  | { ready: false; reason: string };

const model = "claude-opus-5-5";

/** The answer the API is held to: the shape of `AssistReply`. */
const replySchema = {
  type: "object",
  properties: {
    expression: {
      anyOf: [{ type: "string" }, { type: "null" }],
      description:
        "The whole expression and nothing around it, or null where the request cannot be written.",
    },
    note: {
      type: "string",
      description:
        "One short sentence: what the expression computes, or why it cannot be written.",
    },
  },
  required: ["expression", "note"],
  additionalProperties: false,
};

const unreadable = "Claude answered in a shape the editor cannot read.";

const readReply = (text: string): AssistReply => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch (error) {
    // The parser's message quotes the reply: the row shows a sentence instead.
    throw new Error(unreadable, { cause: error });
  }
  if (typeof parsed === "object" && parsed !== null) {
    const { expression, note } = parsed as Record<string, unknown>;
    if (
      (typeof expression === "string" || expression === null) &&
      typeof note === "string"
    ) {
      return { expression, note };
    }
  }
  throw new Error(unreadable);
};

/**
 * Claude Opus through the Anthropic API, called from the page. The key goes
 * from this browser straight to the API, with the instructions, the names of
 * the net and the expression. The SDK is loaded on the first call.
 */
const anthropicModelCall =
  (apiKey: string): ExpressionModelCall<AbortSignal> =>
  async ({ system, messages, signal }) => {
    const { default: Anthropic } = await import("@anthropic-ai/sdk");
    const client = new Anthropic({ apiKey, dangerouslyAllowBrowser: true });
    try {
      const response = await client.messages.create(
        {
          model,
          max_tokens: 16000,
          // The instructions are the same for every call on one net.
          system: [
            {
              type: "text",
              text: system,
              cache_control: { type: "ephemeral" },
            },
          ],
          messages: messages.map(({ role, content }) => ({ role, content })),
          output_config: {
            effort: "low",
            format: { type: "json_schema", schema: replySchema },
          },
        },
        { signal },
      );
      if (response.stop_reason === "refusal") {
        throw new Error("Claude declined to answer this request.");
      }
      if (response.stop_reason === "max_tokens") {
        throw new Error("Claude's answer was cut short. Ask again.");
      }
      const text = response.content.find((block) => block.type === "text");
      if (!text) {
        throw new Error("Claude answered with no text.");
      }
      return readReply(text.text);
    } catch (error) {
      if (
        !(error instanceof Anthropic.APIError) ||
        error instanceof Anthropic.APIUserAbortError
      ) {
        throw error;
      }
      const known: [new (...args: never[]) => Error, string][] = [
        [
          Anthropic.AuthenticationError,
          "The Anthropic API key was not accepted.",
        ],
        [
          Anthropic.PermissionDeniedError,
          "This Anthropic API key may not use Claude Opus.",
        ],
        [
          Anthropic.RateLimitError,
          "The Anthropic API is rate limiting this key. Try again in a moment.",
        ],
        [
          Anthropic.APIConnectionError,
          "The Anthropic API could not be reached.",
        ],
      ];
      const message =
        known.find(([kind]) => error instanceof kind)?.[1] ??
        `The Anthropic API answered with an error (${error.status ?? "no status"}).`;
      throw new Error(message, { cause: error });
    }
  };

/**
 * The assistant a key gives. `missing` says where a key is added, for the
 * field to show where there is none.
 */
export const anthropicAssistant = (
  apiKey: string,
  missing: string,
): ExpressionAssistant =>
  apiKey.trim() === ""
    ? { ready: false, reason: missing }
    : { ready: true, call: anthropicModelCall(apiKey.trim()) };
