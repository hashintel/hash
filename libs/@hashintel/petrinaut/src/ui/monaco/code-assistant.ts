import type {
  AssistantEditReply,
  AssistantEditRequest,
} from "../plugins/assistant-edit";

/** What the editor calls a request for the assistant, where it offers one. */
export const writeWithAssistantLabel = "Write with the assistant";

/**
 * What a code editor needs to take a request for the assistant: who writes,
 * and what the code is. An editor that is given none has no request line.
 */
export type CodeAssistant = {
  /** The `edit` of the assistant the editor shows. */
  edit: (request: AssistantEditRequest) => Promise<AssistantEditReply>;
  /** What the code is, as the request names it: `Firing rate of "Infect"`. */
  label: string;
  /** What the assistant is told of the code: what it is given, and what it returns. */
  guidance: string;
};
