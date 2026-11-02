/**
 * A model that is no model: it searches the docs with the question and
 * answers with the best sections, cited. No key, no network, deterministic,
 * so the chat, the server and the tools can be used and tested without a
 * provider; the answer says plainly that no language model ran.
 */

import {
  emptyUsage,
  type MessagePart,
  type ProviderFactory,
} from "../provider";

interface SearchHit {
  id: string;
  title: string;
  heading: string | null;
  excerpt: string;
}

const lastUserText = (parts: MessagePart[]): string =>
  parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join(" ");

export const offlineProviders: ProviderFactory = {
  id: "offline",
  label: "Offline (search only, no model)",
  credentialEnv: null,
  suggestedModels: [
    { id: "search", label: "Search the docs, no language model" },
  ],
  create: ({ model }) => ({
    id: `offline/${model}`,
    turn: async (request) => {
      const last = request.messages.at(-1);
      const searched = last?.parts.find(
        (part): part is Extract<MessagePart, { type: "tool-result" }> =>
          part.type === "tool-result" && part.name === "search_docs",
      );
      if (searched === undefined) {
        const query = lastUserText(last?.parts ?? []);
        return {
          message: {
            role: "assistant",
            parts: [
              {
                type: "tool-call",
                id: `offline-${request.messages.length}`,
                name: "search_docs",
                input: { query, limit: 3 },
              },
            ],
          },
          stopReason: "tool-use",
          usage: emptyUsage,
        };
      }
      const hits = Array.isArray(searched.output)
        ? (searched.output as SearchHit[])
        : [];
      const text =
        hits.length === 0
          ? "No section matches. (Offline mode: no language model ran.)"
          : [
              "The closest sections (offline mode: no language model ran):",
              "",
              ...hits.map(
                (hit) =>
                  `- ${hit.title}${hit.heading === null ? "" : ` › ${hit.heading}`} [${hit.id}]: ${hit.excerpt}`,
              ),
            ].join("\n");
      request.onText?.(text);
      return {
        message: { role: "assistant", parts: [{ type: "text", text }] },
        stopReason: "end",
        usage: emptyUsage,
      };
    },
  }),
};
