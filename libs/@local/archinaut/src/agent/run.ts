/**
 * The loop, with the model behind an interface: a scripted one for tests
 * and a Claude one for the real thing. Each turn the model either calls
 * tools, whose results go back to it, or answers; the events the loop emits
 * are what the chat renders.
 */

import type { AgentTool } from "./tools";

export type ModelTurn =
  | { kind: "tools"; calls: { id: string; name: string; input: unknown }[] }
  | { kind: "answer"; text: string };

export interface ToolResult {
  id: string;
  name: string;
  input: unknown;
  output: unknown;
}

export interface AgentModel {
  /** The next turn, given the question and every tool result so far. */
  next: (question: string, results: ToolResult[]) => Promise<ModelTurn>;
}

export type AgentEvent =
  | { type: "tool-call"; name: string; input: unknown }
  | { type: "tool-result"; name: string; output: unknown }
  | { type: "answer"; text: string; citations: string[] };

/** Citations as the answer writes them: `[slug]` or `[slug#heading]`. */
export const citationsOf = (text: string): string[] =>
  [...text.matchAll(/\[([a-z0-9-]+(?:\/[a-z0-9-]+)*(?:#[a-z0-9-]+)?)\]/gu)].map((match) => match[1] ?? "");

export const runAgent = async (options: {
  model: AgentModel;
  tools: AgentTool[];
  question: string;
  maxTurns?: number;
}): Promise<AgentEvent[]> => {
  const events: AgentEvent[] = [];
  const results: ToolResult[] = [];
  const byName = new Map(options.tools.map((tool) => [tool.name, tool]));
  for (let turn = 0; turn < (options.maxTurns ?? 12); turn += 1) {
    const next = await options.model.next(options.question, results);
    if (next.kind === "answer") {
      events.push({ type: "answer", text: next.text, citations: citationsOf(next.text) });
      return events;
    }
    for (const call of next.calls) {
      const tool = byName.get(call.name);
      events.push({ type: "tool-call", name: call.name, input: call.input });
      const output =
        tool === undefined
          ? { error: `no tool ${call.name}` }
          : await (async () => {
              const parsed = tool.inputSchema.safeParse(call.input);
              return parsed.success ? tool.run(parsed.data) : { error: parsed.error.message };
            })();
      events.push({ type: "tool-result", name: call.name, output });
      results.push({ ...call, output });
    }
  }
  events.push({ type: "answer", text: "I ran out of turns before answering.", citations: [] });
  return events;
};
