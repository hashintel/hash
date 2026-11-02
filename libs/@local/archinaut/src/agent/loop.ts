/**
 * One turn of the conversation: the model answers or calls tools, the tools
 * run here, their results go back, until it answers. Provider-neutral; the
 * events are what the server streams to the chat.
 */

import { z } from "zod";

import type {
  AgentMessage,
  MessagePart,
  ModelProvider,
  StopReason,
  SystemPrompt,
  ToolSpec,
  Usage,
} from "./model/provider";
import type { AgentTool } from "./tools";

export type AgentEvent =
  | { type: "text"; delta: string }
  | { type: "tool-call"; id: string; name: string; input: unknown }
  | {
      type: "tool-result";
      id: string;
      name: string;
      output: unknown;
      isError: boolean;
    }
  | {
      type: "done";
      model: string;
      stopReason: StopReason | "step-limit";
      usage: Usage;
    };

export const toolSpecOf = (tool: AgentTool): ToolSpec => {
  const schema = z.toJSONSchema(tool.inputSchema, { io: "input" }) as Record<
    string,
    unknown
  >;
  if (schema.type !== "object") {
    throw new Error(
      `tool ${tool.name}: its input schema must be an object at the root`,
    );
  }
  const { $schema: _dialect, ...rest } = schema;
  return {
    name: tool.name,
    description: tool.description,
    inputSchema: rest as ToolSpec["inputSchema"],
  };
};

const addUsage = (left: Usage, right: Usage): Usage => ({
  inputTokens: left.inputTokens + right.inputTokens,
  outputTokens: left.outputTokens + right.outputTokens,
  cacheReadTokens: left.cacheReadTokens + right.cacheReadTokens,
  cacheWriteTokens: left.cacheWriteTokens + right.cacheWriteTokens,
});

const runTool = async (
  tools: Map<string, AgentTool>,
  call: Extract<MessagePart, { type: "tool-call" }>,
) => {
  const tool = tools.get(call.name);
  if (tool === undefined) {
    return { output: { error: `no tool ${call.name}` }, isError: true };
  }
  const parsed = tool.inputSchema.safeParse(call.input);
  if (!parsed.success) {
    return { output: { error: z.prettifyError(parsed.error) }, isError: true };
  }
  try {
    const output = await tool.run(parsed.data);
    const isError =
      typeof output === "object" && output !== null && "error" in output;
    return { output, isError };
  } catch (cause) {
    return {
      output: { error: cause instanceof Error ? cause.message : String(cause) },
      isError: true,
    };
  }
};

/**
 * Runs the model from `messages` (the history, ending with the user's
 * message) until it answers, and returns the messages the turn added.
 */
export const runTurn = async (options: {
  provider: ModelProvider;
  system: SystemPrompt;
  messages: AgentMessage[];
  tools: AgentTool[];
  emit: (event: AgentEvent) => void;
  signal?: AbortSignal;
  maxSteps?: number;
}): Promise<AgentMessage[]> => {
  const tools = new Map(options.tools.map((tool) => [tool.name, tool]));
  const specs = options.tools.map(toolSpecOf);
  const added: AgentMessage[] = [];
  let usage: Usage = {
    inputTokens: 0,
    outputTokens: 0,
    cacheReadTokens: 0,
    cacheWriteTokens: 0,
  };
  for (let step = 0; step < (options.maxSteps ?? 12); step += 1) {
    const result = await options.provider.turn({
      system: options.system,
      messages: [...options.messages, ...added],
      tools: specs,
      signal: options.signal,
      onText: (delta) => options.emit({ type: "text", delta }),
    });
    usage = addUsage(usage, result.usage);
    added.push(result.message);
    const calls = result.message.parts.filter(
      (part): part is Extract<MessagePart, { type: "tool-call" }> =>
        part.type === "tool-call",
    );
    if (result.stopReason !== "tool-use" || calls.length === 0) {
      options.emit({
        type: "done",
        model: options.provider.id,
        stopReason: result.stopReason,
        usage,
      });
      return added;
    }
    for (const call of calls) {
      options.emit({
        type: "tool-call",
        id: call.id,
        name: call.name,
        input: call.input,
      });
    }
    // Every result of one step goes back in one message, as the APIs expect.
    const results = await Promise.all(
      calls.map((call) => runTool(tools, call)),
    );
    const parts: MessagePart[] = calls.map((call, index) => {
      const { output, isError } = results[index] ?? {
        output: null,
        isError: true,
      };
      options.emit({
        type: "tool-result",
        id: call.id,
        name: call.name,
        output,
        isError,
      });
      return {
        type: "tool-result",
        id: call.id,
        name: call.name,
        output,
        isError,
      };
    });
    added.push({ role: "user", parts });
  }
  options.emit({
    type: "done",
    model: options.provider.id,
    stopReason: "step-limit",
    usage,
  });
  return added;
};

/** Citations as an answer writes them: `[slug]` or `[slug#heading]`. */
export const citationsOf = (text: string): string[] =>
  [...text.matchAll(/\[([a-z0-9-]+(?:\/[a-z0-9-]+)*(?:#[a-z0-9-]+)?)\]/gu)].map(
    (match) => match[1] ?? "",
  );

export const systemRules = [
  "You answer questions about this codebase's architecture from its documentation bundle, never from memory of the code.",
  "Cite every claim with the section it comes from, as [slug] or [slug#heading], using ids that search_docs or read_page returned.",
  "For any question about dependencies, rules, interfaces or layers, call read_model: the model is exact and the prose may lag.",
  "When a drawing would help, call render_view once with the smallest view that answers, then refer to its notes.",
  "Search with keywords, not sentences. Layer ids are dotted paths exactly as the architecture below writes them.",
].join("\n");
