import type {
  ConversationRecord,
  ConversationRecordPart,
} from "./conversation-record";

type ToolPart = {
  readonly toolCallId: string;
  readonly toolName: string;
  readonly state: string;
  readonly input?: unknown;
};

/** A tool part's call, in either of the AI SDK's tool part shapes. */
const toolPartOf = (part: ConversationRecordPart): ToolPart | undefined => {
  if (part.type === "dynamic-tool") return part;
  if (part.type.startsWith("tool-") && "toolCallId" in part) {
    return { ...part, toolName: part.type.slice("tool-".length) };
  }
  return undefined;
};

/** Every tool call the record holds, in the order it holds them, with its submission. */
export const recordedCallsOf = (record: ConversationRecord | undefined) =>
  (record?.messages ?? []).flatMap((message) =>
    message.parts.flatMap((part) => {
      const call = toolPartOf(part);
      return call === undefined
        ? []
        : [{ ...call, submissionId: message.submissionId }];
    }),
  );
