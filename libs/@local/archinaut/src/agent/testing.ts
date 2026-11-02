/** A provider family whose model plays a script, for tests of the loop and the server. */

import {
  emptyUsage,
  type ProviderFactory,
  type TurnRequest,
  type TurnResult,
} from "./model/provider";

export type Script = (request: TurnRequest) => TurnResult;

export const answer = (text: string): TurnResult => ({
  message: { role: "assistant", parts: [{ type: "text", text }] },
  stopReason: "end",
  usage: emptyUsage,
});

export const callTools = (
  ...calls: { name: string; input: unknown }[]
): TurnResult => ({
  message: {
    role: "assistant",
    parts: calls.map((call, index) => ({
      type: "tool-call",
      id: `call-${index}-${call.name}`,
      name: call.name,
      input: call.input,
    })),
  },
  stopReason: "tool-use",
  usage: emptyUsage,
});

/** `scripted/<name>` runs `scripts[name]`; every turn it plays is recorded. */
export const scriptedProviders = (scripts: Record<string, Script>) => {
  const seen: { model: string; request: TurnRequest }[] = [];
  const factory: ProviderFactory = {
    id: "scripted",
    label: "Scripted",
    credentialEnv: null,
    suggestedModels: Object.keys(scripts).map((id) => ({ id, label: id })),
    create: ({ model }) => ({
      id: `scripted/${model}`,
      turn: async (request) => {
        seen.push({ model, request });
        const script = scripts[model];
        if (script === undefined) {
          throw new Error(`no script ${model}`);
        }
        const result = script(request);
        for (const part of result.message.parts) {
          if (part.type === "text") {
            request.onText?.(part.text);
          }
        }
        return result;
      },
    }),
  };
  return { factory, seen };
};
