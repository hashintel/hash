/**
 * What the editor asks of the plugin assistant's `edit`: to write or change
 * the text of one of its inputs from a request in words. The editor checks
 * each text it gets back and asks again with what its check said, so a text
 * reaches the input only once it passes.
 */

/** A text with what the editor's check says of it, one problem each. No problem where it passes. */
export interface CheckedText {
  readonly text: string;
  readonly problems: readonly string[];
}

/** One request to write or change the text of an input. */
export interface AssistantEditRequest {
  /** What the user asks for, in words. */
  readonly instruction: string;
  /** The whole text of the input as it stands. Empty where the input is. */
  readonly text: string;
  /**
   * The part of `text` the user selected, as offsets into it. `null` where
   * nothing is selected.
   */
  readonly selection: { readonly from: number; readonly to: number } | null;
  /** What the text is: its language, and the name of what it belongs to. */
  readonly target: { readonly language: string; readonly label: string };
  /**
   * What the editor knows that whoever writes needs: the language, what the
   * text is for, and the names it can use. The same for every request on
   * one input of one net.
   */
  readonly guidance: string;
  /** What the editor's check says of `text`. */
  readonly problems: readonly string[];
  /** The texts written for this instruction so far, oldest first. None passed the check. */
  readonly previous: readonly CheckedText[];
  /** Aborted when the user stops the request or leaves the input. */
  readonly signal: AbortSignal;
}

/**
 * The answer to a request. `text` replaces the selection where the request
 * has one, and the whole text of the input where it has none.
 */
export type AssistantEditReply =
  | { readonly kind: "edit"; readonly text: string; readonly note: string }
  /** The instruction cannot be followed: `note` says why. */
  | { readonly kind: "declined"; readonly note: string };

/** One turn of an exchange with a language model. */
export interface AssistantEditMessage {
  readonly role: "user" | "assistant";
  readonly content: string;
}

const listOf = (problems: readonly string[]): string =>
  problems.map((problem) => `- ${problem}`).join("\n");

/** The instruction as a model first reads it, with the text of the input and what the check says of it. */
const openingMessage = ({
  instruction,
  text,
  selection,
  problems,
}: AssistantEditRequest): string => {
  const asked = `<request>\n${instruction}\n</request>`;
  if (text.trim() === "") {
    return `${asked}\n\nThe input is empty.`;
  }
  return [
    asked,
    `<current_text>\n${text}\n</current_text>`,
    ...(selection
      ? [
          `The request is about this part of it, and your answer replaces this part only:\n<selection>\n${text.slice(selection.from, selection.to)}\n</selection>`,
        ]
      : []),
    ...(problems.length > 0
      ? [`The editor's check says of the current text:\n${listOf(problems)}`]
      : []),
  ].join("\n\n");
};

/**
 * A request as an exchange with a language model: the guidance as the
 * system prompt, the instruction with the text of the input, then each text
 * already written with what the check said of it. An assistant that only
 * reaches a model sends these and answers with the text the model writes.
 */
export const assistantEditMessages = (
  request: AssistantEditRequest,
): { system: string; messages: AssistantEditMessage[] } => ({
  system: request.guidance,
  messages: [
    { role: "user", content: openingMessage(request) },
    ...request.previous.flatMap(
      ({ text, problems }): AssistantEditMessage[] => [
        { role: "assistant", content: text },
        {
          role: "user",
          content: `The editor's check does not pass this text:\n${listOf(problems)}\n\nWrite it again so that it checks.`,
        },
      ],
    ),
  ],
});
