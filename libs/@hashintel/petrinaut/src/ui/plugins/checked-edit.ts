/**
 * Asks the plugin assistant's `edit` for a text until the editor's check
 * passes one: each text that fails goes back with what the check said of
 * it. Nothing is given that does not check.
 */
import type {
  AssistantEditReply,
  AssistantEditRequest,
  CheckedText,
} from "./assistant-edit";

/** How an exchange ended. Each way lists the texts that failed the check. */
export type CheckedEditResult =
  /** `text` passed the check. */
  | { kind: "written"; text: string; note: string; attempts: CheckedText[] }
  /** The assistant wrote nothing: `note` says why. */
  | { kind: "declined"; note: string; attempts: CheckedText[] }
  /** No text passed the check in the attempts allowed. */
  | { kind: "unchecked"; attempts: CheckedText[] };

/**
 * Calls `edit` with `request`, has `check` judge the text it answers, and
 * calls again with every failed text under `previous`, up to `maxAttempts`
 * times. One call is made at a time. It stops where the request's signal
 * is aborted, and throws what the signal was aborted with.
 */
export const editUntilChecked = async ({
  edit,
  request,
  check,
  maxAttempts = 4,
  onAttempt,
}: {
  edit: (request: AssistantEditRequest) => Promise<AssistantEditReply>;
  /** What is asked. `previous` is filled here. */
  request: Omit<AssistantEditRequest, "previous">;
  /** What the editor's check says of a text `edit` answered: one problem each, none where it passes. */
  check: (text: string) => Promise<readonly string[]> | readonly string[];
  maxAttempts?: number;
  /** Told of each text that failed, with how many have by then. */
  onAttempt?: (attempt: CheckedText, attempts: number) => void;
}): Promise<CheckedEditResult> => {
  const attempts: CheckedText[] = [];
  const { signal } = request;

  while (attempts.length < maxAttempts) {
    signal.throwIfAborted();
    const reply = await edit({ ...request, previous: [...attempts] });
    signal.throwIfAborted();
    if (reply.kind === "declined") {
      return { kind: "declined", note: reply.note, attempts };
    }
    const problems = await check(reply.text);
    signal.throwIfAborted();
    if (problems.length === 0) {
      return { kind: "written", text: reply.text, note: reply.note, attempts };
    }
    const attempt = { text: reply.text, problems };
    attempts.push(attempt);
    onAttempt?.(attempt, attempts.length);
  }
  return { kind: "unchecked", attempts };
};
