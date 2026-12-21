import type { PetrinautAiMessage } from "../../../hosts/petrinaut/chat-message";

export type MessagePart = PetrinautAiMessage["parts"][number];
export type TextPart = Extract<MessagePart, { type: "text" }>;
type TextItem = { key: string; part: TextPart };

/** Optional AI SDK data parts. The mediation producer owns their emission. */
export type VoiceAgentLine = { text: string; state: "streaming" | "done" };
export type VoiceBrief = {
  fields: Record<string, string>;
  state: "streaming" | "done";
  preparationFailed?: boolean;
};

/** What the thread leaves to the host in a message: its text, for a system note, and what Voice turns left. */
export type MessageRenderItems = {
  answers: TextItem[];
  brief?: VoiceBrief;
  voiceAgentReply?: VoiceAgentLine;
  voiceAgentWrapUp?: VoiceAgentLine;
};

/** A message's text and the data parts Voice turns left in it. */
export const getMessageRenderItems = (
  message: PetrinautAiMessage,
): MessageRenderItems => {
  const turn: MessageRenderItems = { answers: [] };
  message.parts.forEach((part, index) => {
    const key = `${message.id}-${index}`;
    if (part.type === "text") {
      turn.answers.push({ key, part });
    } else if (
      "data" in part &&
      typeof part.data === "object" &&
      part.data !== null
    ) {
      const data = part.data as Record<string, unknown>;
      const state = data.state === "streaming" ? "streaming" : "done";
      if (
        part.type === "data-brief" &&
        typeof data.fields === "object" &&
        data.fields !== null
      ) {
        const fields = Object.fromEntries(
          Object.entries(data.fields).filter(
            (entry): entry is [string, string] => typeof entry[1] === "string",
          ),
        );
        turn.brief = {
          fields,
          state,
          ...(data.preparationFailed === true
            ? { preparationFailed: true }
            : {}),
        };
      } else if (typeof data.text === "string") {
        if (part.type === "data-voiceAgentReply")
          turn.voiceAgentReply = { text: data.text, state };
        if (part.type === "data-voiceAgentWrapUp")
          turn.voiceAgentWrapUp = { text: data.text, state };
      }
    }
  });
  return turn;
};
