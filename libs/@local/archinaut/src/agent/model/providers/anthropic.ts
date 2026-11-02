/**
 * Claude through the Anthropic SDK: neutral messages to Messages API
 * params and the streamed reply back. Thinking is adaptive (the default on
 * current models) at the configured effort; the reply's own content is kept
 * as `native` so its thinking blocks replay unchanged.
 *
 * Not set, because SDK 0.74.0 has no field for it: the server-side
 * refusal `fallbacks` parameter and the `xhigh` effort.
 */

import Anthropic from "@anthropic-ai/sdk";

import type {
  AgentMessage,
  MessagePart,
  ModelProvider,
  ProviderFactory,
  StopReason,
  TurnRequest,
} from "../provider";

const providerId = "anthropic";

const toolResultContent = (output: unknown): string =>
  typeof output === "string" ? output : JSON.stringify(output);

export const toAnthropicMessages = (
  messages: AgentMessage[],
): Anthropic.MessageParam[] =>
  messages.map((message): Anthropic.MessageParam => {
    if (
      message.role === "assistant" &&
      message.native?.provider === providerId
    ) {
      return {
        role: "assistant",
        content: message.native.content as Anthropic.ContentBlockParam[],
      };
    }
    const content = message.parts.flatMap(
      (part): Anthropic.ContentBlockParam[] => {
        switch (part.type) {
          case "text":
            return part.text === "" ? [] : [{ type: "text", text: part.text }];
          case "tool-call":
            return [
              {
                type: "tool_use",
                id: part.id,
                name: part.name,
                input: part.input,
              },
            ];
          case "tool-result":
            return [
              {
                type: "tool_result",
                tool_use_id: part.id,
                content: toolResultContent(part.output),
                is_error: part.isError,
              },
            ];
        }
      },
    );
    return { role: message.role, content };
  });

const stopReasonOf = (reason: Anthropic.StopReason | null): StopReason => {
  switch (reason) {
    case "tool_use":
      return "tool-use";
    case "max_tokens":
      return "max-tokens";
    case "refusal":
      return "refusal";
    default:
      return "end";
  }
};

export const toAnthropicParams = (
  model: string,
  effort: Anthropic.OutputConfig["effort"],
  request: TurnRequest,
): Anthropic.MessageStreamParams => ({
  model,
  max_tokens: 16000,
  system: [
    { type: "text", text: request.system.rules },
    // The architecture changes only on a rebuild, so it caches across turns.
    {
      type: "text",
      text: request.system.reference,
      cache_control: { type: "ephemeral" },
    },
  ],
  tools: request.tools.map((tool) => ({
    name: tool.name,
    description: tool.description,
    input_schema: tool.inputSchema,
  })),
  messages: toAnthropicMessages(request.messages),
  output_config: { effort },
});

export const createAnthropicProvider = (options: {
  model: string;
  apiKey: string;
  effort: Anthropic.OutputConfig["effort"];
  /** For tests: the SDK's fetch. */
  fetch?: typeof globalThis.fetch;
}): ModelProvider => {
  const client = new Anthropic({
    apiKey: options.apiKey,
    ...(options.fetch === undefined ? {} : { fetch: options.fetch }),
  });
  return {
    id: `${providerId}/${options.model}`,
    turn: async (request) => {
      const stream = client.messages.stream(
        toAnthropicParams(options.model, options.effort, request),
        {
          signal: request.signal,
        },
      );
      stream.on("text", (delta) => request.onText?.(delta));
      const reply = await stream.finalMessage();
      return {
        message: {
          role: "assistant",
          parts: reply.content.flatMap((block): MessagePart[] =>
            block.type === "text"
              ? [{ type: "text", text: block.text }]
              : block.type === "tool_use"
                ? [
                    {
                      type: "tool-call",
                      id: block.id,
                      name: block.name,
                      input: block.input,
                    },
                  ]
                : [],
          ),
          native: { provider: providerId, content: reply.content },
        },
        stopReason: stopReasonOf(reply.stop_reason),
        usage: {
          inputTokens: reply.usage.input_tokens,
          outputTokens: reply.usage.output_tokens,
          cacheReadTokens: reply.usage.cache_read_input_tokens ?? 0,
          cacheWriteTokens: reply.usage.cache_creation_input_tokens ?? 0,
        },
      };
    },
  };
};

export const anthropicProviders: ProviderFactory = {
  id: providerId,
  label: "Claude",
  credentialEnv: "ANTHROPIC_API_KEY",
  suggestedModels: [
    { id: "claude-opus-5-5", label: "Claude Opus 5.5" },
    { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
    { id: "claude-haiku-5-5", label: "Claude Haiku 5.5" },
    { id: "claude-fable-5-1", label: "Claude Fable 5.1" },
  ],
  create: ({ model, credential, effort }) =>
    createAnthropicProvider({ model, apiKey: credential ?? "", effort }),
};
