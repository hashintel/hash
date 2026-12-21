/**
 * What the editor asks of a plugin's `textEdit`: to write or change the text
 * of one of its inputs from a request in words. The request carries the
 * editor's check of that input, for a plugin that wants to answer with a
 * text that passes. The editor puts the answer in the input and checks it
 * there as it checks what the user types.
 */

/** A text with what the editor's check says of it, one problem each. No problem where it passes. */
export interface CheckedText {
  readonly text: string;
  readonly problems: readonly string[];
}

/** One request to write or change the text of an input. */
export interface TextEditRequest {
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
  /**
   * What the editor's check says of the input with `text` as the answer:
   * one problem each, none where it passes. It checks this input only,
   * against the net as it was when the request was made.
   */
  readonly check: (text: string) => Promise<readonly string[]>;
  /** Aborted when the user stops the request or leaves the input. */
  readonly signal: AbortSignal;
}

/**
 * The answer to a request. `text` replaces the selection where the request
 * has one, and the whole text of the input where it has none.
 */
export type TextEditReply =
  | { readonly kind: "edit"; readonly text: string; readonly note: string }
  /** The instruction cannot be followed: `note` says why. */
  | { readonly kind: "declined"; readonly note: string };

/** One turn of an exchange with a language model. */
export interface TextEditMessage {
  readonly role: "user" | "assistant";
  readonly content: string;
}

const listOf = (problems: readonly string[]): string =>
  problems.map((problem) => `- ${problem}`).join("\n");

/** The part of the input a request is about: its selection, or all of it. */
export const textEditScope = ({
  text,
  selection,
}: Pick<TextEditRequest, "text" | "selection">): string =>
  selection ? text.slice(selection.from, selection.to) : text;

/** The instruction as a model first reads it, with the text of the input and what the check says of it. */
const openingMessage = (
  { instruction, text, selection }: TextEditRequest,
  problems: readonly string[],
): string => {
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
 * system prompt, the instruction with the text of the input and what the
 * check says of it, then each text of `previous` with what the check said
 * of it. A plugin that only reaches a model sends these and answers with
 * the text the model writes.
 */
export const textEditMessages = (
  request: TextEditRequest,
  {
    problems = [],
    previous = [],
  }: {
    /** What `request.check` says of the text the input holds. */
    problems?: readonly string[];
    /** The texts written for this request so far that did not pass, oldest first. */
    previous?: readonly CheckedText[];
  } = {},
): { system: string; messages: TextEditMessage[] } => ({
  system: request.guidance,
  messages: [
    { role: "user", content: openingMessage(request, problems) },
    ...previous.flatMap((attempt): TextEditMessage[] => [
      { role: "assistant", content: attempt.text },
      {
        role: "user",
        content: `The editor's check does not pass this text:\n${listOf(attempt.problems)}\n\nWrite it again so that it checks.`,
      },
    ]),
  ],
});

/**
 * Asks `write` for a text until the request's check passes one, up to
 * `maxAttempts` times: each text that fails goes back to `write` with what
 * the check said of it. Where none passes it answers with the last one,
 * which the editor then shows with what its check says. One call is made at
 * a time. It stops where the request's signal is aborted, and throws what
 * the signal was aborted with.
 */
export const writeUntilChecked = async ({
  request,
  write,
  maxAttempts = 4,
}: {
  request: TextEditRequest;
  /** Answers once, given what the check says of the text the input holds and of each text written so far. */
  write: (asked: {
    problems: readonly string[];
    previous: readonly CheckedText[];
  }) => Promise<TextEditReply>;
  maxAttempts?: number;
}): Promise<TextEditReply> => {
  const { signal } = request;
  signal.throwIfAborted();
  const current = textEditScope(request);
  const problems = current.trim() === "" ? [] : await request.check(current);
  const previous: CheckedText[] = [];

  for (;;) {
    signal.throwIfAborted();
    const reply = await write({ problems, previous: [...previous] });
    signal.throwIfAborted();
    if (reply.kind === "declined" || previous.length + 1 >= maxAttempts) {
      return reply;
    }
    const failed = await request.check(reply.text);
    if (failed.length === 0) {
      return reply;
    }
    previous.push({ text: reply.text, problems: failed });
  }
};
