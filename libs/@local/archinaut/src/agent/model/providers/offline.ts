/**
 * A model that is no model. A question starting "draw" or "show" draws the
 * neighbourhood of the layer it ends on, taking the first suggestion when
 * the name is not an exact id; any other question searches the docs and
 * answers with the best sections, cited. No key, no network,
 * deterministic, so the chat, the server and the tools can be used and
 * tested without a provider; every answer says plainly that no language
 * model ran.
 */

import {
  emptyUsage,
  type AgentMessage,
  type MessagePart,
  type ProviderFactory,
  type TurnResult,
} from "../provider";

interface SearchHit {
  id: string;
  title: string;
  heading: string | null;
  excerpt: string;
}

type ToolResult = Extract<MessagePart, { type: "tool-result" }>;

const notice = "(offline mode: no language model ran)";

const textOf = (parts: MessagePart[]): string =>
  parts.flatMap((part) => (part.type === "text" ? [part.text] : [])).join(" ");

/** The reader's question: the last user message that carries text. */
const questionOf = (messages: AgentMessage[]): string =>
  textOf(
    messages.findLast(
      (message) =>
        message.role === "user" &&
        message.parts.some((part) => part.type === "text"),
    )?.parts ?? [],
  );

/** "Draw the layers around the simulation." → "simulation". */
export const drawingSubject = (question: string): string | null => {
  const match = /^\s*(?:draw|show)\b(.*)$/iu.exec(question);
  if (match === null) {
    return null;
  }
  const words = (match[1] ?? "")
    .replace(/[^\w.:/-]+/gu, " ")
    .trim()
    .split(/\s+/u)
    .filter((word) => word !== "");
  const last = words.at(-1)?.replace(/[.]+$/u, "");
  return last === undefined || last === "" ? null : last;
};

const call = (
  messages: AgentMessage[],
  name: string,
  input: unknown,
): TurnResult => ({
  message: {
    role: "assistant",
    parts: [
      {
        type: "tool-call",
        id: `offline-${messages.length}`,
        name,
        input,
      },
    ],
  },
  stopReason: "tool-use",
  usage: emptyUsage,
});

const answer = (text: string, onText?: (delta: string) => void): TurnResult => {
  onText?.(text);
  return {
    message: { role: "assistant", parts: [{ type: "text", text }] },
    stopReason: "end",
    usage: emptyUsage,
  };
};

const drawNeighbourhood = (messages: AgentMessage[], focus: string) =>
  call(messages, "render_view", {
    view: { kind: "neighbourhood", focus },
  });

const answerFromDrawing = (
  messages: AgentMessage[],
  result: ToolResult,
  onText?: (delta: string) => void,
): TurnResult => {
  const output = result.output as {
    drawn?: string;
    nodes?: number;
    edges?: number;
    notes?: string[];
    error?: string;
    suggestions?: string[];
  };
  const tries = messages.filter((message) =>
    message.parts.some(
      (part) => part.type === "tool-result" && part.name === "render_view",
    ),
  ).length;
  const suggestion = output.suggestions?.[0];
  if (result.isError && suggestion !== undefined && tries === 1) {
    return drawNeighbourhood(messages, suggestion);
  }
  if (result.isError) {
    return answer(
      `I could not draw that: ${output.error ?? "no view"} ${notice}`,
      onText,
    );
  }
  // The notes print under the drawing itself.
  return answer(
    `Drew ${output.drawn ?? "the view"}: ${output.nodes ?? 0} nodes and ${output.edges ?? 0} edges ${notice}.`,
    onText,
  );
};

const answerFromSearch = (
  result: ToolResult,
  onText?: (delta: string) => void,
): TurnResult => {
  const hits = Array.isArray(result.output)
    ? (result.output as SearchHit[])
    : [];
  return answer(
    hits.length === 0
      ? `No section matches ${notice}.`
      : [
          `The closest sections ${notice}:`,
          "",
          ...hits.map(
            (hit) =>
              `- ${hit.title}${hit.heading === null ? "" : ` › ${hit.heading}`} [${hit.id}]: ${hit.excerpt}`,
          ),
        ].join("\n"),
    onText,
  );
};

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
      const result = last?.parts.find(
        (part): part is ToolResult => part.type === "tool-result",
      );
      if (result?.name === "render_view") {
        return answerFromDrawing(request.messages, result, request.onText);
      }
      if (result?.name === "search_docs") {
        return answerFromSearch(result, request.onText);
      }
      const question = questionOf(request.messages);
      const subject = drawingSubject(question);
      return subject === null
        ? call(request.messages, "search_docs", { query: question, limit: 3 })
        : drawNeighbourhood(request.messages, subject);
    },
  }),
};
