import { css } from "@hashintel/ds-helpers/css";
import {
  assistExpression,
  canAssist,
  type ExpressionModel,
  type ExpressionTarget,
} from "@hashintel/petrinaut-core";

import { AssistantRequest } from "../../shared/assistant-request";

import type { ExpressionAssistant } from "../assistant";

const currentStyle = css({
  minWidth: "[0]",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  fontFamily: "mono",
  color: "neutral.s100",
});

/** What the row says of an expression the field did not take. */
const outdated =
  "The text or the net changed while the assistant was writing. Ask again.";

/** What the empty request asks for, by what the field holds. */
const placeholderOf = (
  target: ExpressionTarget,
  hasCurrent: boolean,
  fixable: boolean,
): string => {
  if (fixable) {
    return "Say what to change, or press Enter to fix it";
  }
  if (hasCurrent) {
    return "Say what to change";
  }
  return target.kind === "metric"
    ? "Say what the metric should give"
    : "Say what should hold";
};

/**
 * The field as a request in words: what is typed here is given to the
 * assistant with the expression the field holds, and the expression it
 * writes is handed back once the check of the editor passes it. Nothing is
 * handed back that does not check.
 */
export const PromptBar: React.FC<{
  assistant: ExpressionAssistant;
  /** The expression the field holds now. */
  current: string;
  model: ExpressionModel;
  target: ExpressionTarget;
  /**
   * Hands the field the expression written for the text `askedFor`. False
   * where the field does not take it: the text or the names it is checked
   * against changed while it was being written.
   */
  onWritten: (expression: string, askedFor: string) => boolean;
  onClose: () => void;
}> = ({ assistant, current, model, target, onWritten, onClose }) => {
  const hasCurrent = current.trim() !== "";

  return (
    <AssistantRequest
      label="What the expression should give"
      placeholder={placeholderOf(
        target,
        hasCurrent,
        canAssist("", current, model, target),
      )}
      askable={(request) => canAssist(request, current, model, target)}
      closeLabel="Back to the expression"
      onClose={onClose}
      idle={
        hasCurrent ? (
          <>
            <span>Now</span>
            <span className={currentStyle}>{current}</span>
          </>
        ) : (
          "Enter writes it. Esc goes back."
        )
      }
      ask={async ({ request, signal, onAttempt }) => {
        const result = await assistExpression({
          request,
          current,
          model,
          target,
          call: assistant,
          signal,
          onAttempt: (attempt, attempts) => {
            const [problem] = attempt.diagnostics;
            if (problem) {
              onAttempt(attempts, problem.message);
            }
          },
        });
        if (result.kind === "written") {
          // The request was sent with the text and the names of one render,
          // and the field may hold others by the time it is answered.
          return onWritten(result.expression, current) ? null : outdated;
        }
        if (result.kind === "declined") {
          return result.note;
        }
        const last = result.attempts.at(-1)?.diagnostics[0]?.message;
        return `No expression passed the check in ${result.attempts.length} attempts.${last ? ` The last one: ${last}` : ""}`;
      }}
    />
  );
};
