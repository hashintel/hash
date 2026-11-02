/**
 * What a model is to the agent: something that answers one turn. The loop,
 * the tools and the conversation are the agent's; a provider only maps the
 * neutral messages below to its API and back. Switching models is choosing
 * another provider, mid-conversation included.
 */

export type Effort = "low" | "medium" | "high" | "max";

export type MessagePart =
  | { type: "text"; text: string }
  | { type: "tool-call"; id: string; name: string; input: unknown }
  | {
      type: "tool-result";
      id: string;
      name: string;
      output: unknown;
      isError: boolean;
    };

/**
 * One message of the conversation. `native` keeps what the provider
 * returned, verbatim, so the same provider can replay it exactly (Claude's
 * thinking blocks must come back unchanged); any other provider reads
 * `parts`.
 */
export interface AgentMessage {
  role: "user" | "assistant";
  parts: MessagePart[];
  native?: { provider: string; content: unknown };
}

/** A tool as a model sees it: the JSON Schema of its input, an object at the root. */
export interface ToolSpec {
  name: string;
  description: string;
  inputSchema: { type: "object"; [key: string]: unknown };
}

/** The system prompt in two parts: the rules, and a large stable document a provider may cache. */
export interface SystemPrompt {
  rules: string;
  reference: string;
}

export interface TurnRequest {
  system: SystemPrompt;
  messages: AgentMessage[];
  tools: ToolSpec[];
  signal?: AbortSignal;
  /** Receives the answer's text as it streams. */
  onText?: (delta: string) => void;
}

export type StopReason = "end" | "tool-use" | "max-tokens" | "refusal";

export interface Usage {
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens: number;
  cacheWriteTokens: number;
}

export interface TurnResult {
  message: AgentMessage & { role: "assistant" };
  stopReason: StopReason;
  usage: Usage;
}

export interface ModelProvider {
  /** `provider/model`, as the registry resolved it. */
  id: string;
  turn: (request: TurnRequest) => Promise<TurnResult>;
}

/** One provider family: how to make a model of it, and whether it needs a key. */
export interface ProviderFactory {
  id: string;
  label: string;
  /** The environment variable its key is read from, or null for a provider that needs none. */
  credentialEnv: string | null;
  /** Models to offer in a picker; any other id the provider accepts works too. */
  suggestedModels: { id: string; label: string }[];
  create: (options: {
    model: string;
    credential: string | null;
    effort: Effort;
  }) => ModelProvider;
}

export const emptyUsage: Usage = {
  inputTokens: 0,
  outputTokens: 0,
  cacheReadTokens: 0,
  cacheWriteTokens: 0,
};
