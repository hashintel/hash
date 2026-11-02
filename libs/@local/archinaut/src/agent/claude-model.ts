/**
 * The Claude side of the loop: the SDK's tool runner over the agent's
 * tools, the architecture as a cached system prompt, streaming on. Never
 * called from the tests; the prototype type-checks it and stops there.
 *
 * `@anthropic-ai/sdk` resolves from the repository root today
 * (hash-ai-worker-ts depends on it); a real implementation declares it in
 * this package.
 */

import Anthropic from "@anthropic-ai/sdk";
import { betaZodTool } from "@anthropic-ai/sdk/helpers/beta/zod";

import type { AgentTool } from "./tools";

export const defaultModel = "claude-opus-5-5";

/** The system prompt: the rules of the game, then the whole architecture, cached. */
export const systemPrompt = (architectureMd: string): Anthropic.Beta.BetaTextBlockParam[] => [
  {
    type: "text",
    text: [
      "You answer questions about this codebase's architecture from its documentation bundle, never from memory of the code.",
      "Cite every claim with the section it comes from, as [slug] or [slug#heading], using ids that search_docs or read_page returned.",
      "For any question about dependencies, rules, interfaces or layers, call read_model: the model is exact and the prose may lag.",
      "When a drawing would help, call render_view once with the smallest view that answers, then refer to its notes.",
      "Layer ids are dotted paths exactly as the architecture below writes them.",
    ].join("\n"),
  },
  {
    type: "text",
    text: architectureMd,
    cache_control: { type: "ephemeral" },
  },
];

export const toAnthropicTools = (tools: AgentTool[]) =>
  tools.map((tool) =>
    betaZodTool({
      name: tool.name,
      description: tool.description,
      inputSchema: tool.inputSchema,
      run: async (input) => JSON.stringify(await tool.run(input)),
    }),
  );

export const askClaude = async (options: {
  client: Anthropic;
  tools: AgentTool[];
  architectureMd: string;
  messages: Anthropic.Beta.BetaMessageParam[];
  model?: string;
  onText?: (delta: string) => void;
}) => {
  const runner = options.client.beta.messages.toolRunner({
    model: options.model ?? defaultModel,
    max_tokens: 16000,
    system: systemPrompt(options.architectureMd),
    tools: toAnthropicTools(options.tools),
    messages: options.messages,
    output_config: { effort: "medium" },
    stream: true,
    max_iterations: 12,
  });
  for await (const stream of runner) {
    stream.on("text", (delta) => options.onText?.(delta));
    await stream.finalMessage();
  }
  return runner.done();
};
