import { css } from "@hashintel/ds-helpers/css";
import {
  assistInstructions,
  canAssist,
  expressionProblems,
  type ExpressionModel,
  type ExpressionTarget,
} from "@hashintel/petrinaut-core";

import { AssistantRequest } from "../../shared/assistant-request";
import { expressionLanguageId, type ExpressionAssistant } from "../assistant";

const currentStyle = css({
  minWidth: "[0]",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  fontFamily: "mono",
  color: "neutral.s100",
});

/** What the row says of an expression the field did not take. */
const outdated = "The text changed while the assistant was writing. Ask again.";

/** What an empty request asks for. */
const fixRequest =
  "Fix the expression so that it checks. Keep what it computes.";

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
 * assistant with the expression the field holds and the check of the field,
 * and the expression it writes is handed back, whether it checks or not:
 * the field marks it as it marks what is typed.
 */
export const PromptBar: React.FC<{
  assistant: ExpressionAssistant;
  /** The expression the field holds now. */
  current: string;
  model: ExpressionModel;
  target: ExpressionTarget;
  /**
   * Hands the field the expression written for the text `askedFor`. False
   * where the field does not take it: its text changed while the expression
   * was being written.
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
      ask={async ({ request, signal, onChecked }) => {
        const reply = await assistant.edit({
          instruction: request.trim() === "" ? fixRequest : request.trim(),
          text: current,
          // The field asks for the whole expression: its check judges nothing less.
          selection: null,
          target: { language: expressionLanguageId, label: assistant.label },
          guidance: assistInstructions(model, target),
          check: (written) => {
            const problems = expressionProblems(written, model, target);
            // The expression the field holds is not one the assistant wrote.
            if (written !== current) {
              onChecked(written, problems);
            }
            return Promise.resolve(problems);
          },
          signal,
        });
        // A request that was stopped writes nothing, whenever it is answered.
        signal.throwIfAborted();
        if (reply.kind === "declined") {
          return reply.note;
        }
        // The request was sent with the text of one render, and the field
        // may hold another by the time it is answered.
        return onWritten(reply.text.trim(), current) ? null : outdated;
      }}
    />
  );
};
