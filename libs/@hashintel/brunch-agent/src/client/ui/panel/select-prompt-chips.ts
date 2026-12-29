import type { PromptChip } from "../chat/prompt-chips";

/**
 * Quick-action chips shown when the net already has content — they ask the
 * AI to audit or describe the existing model rather than build from scratch.
 */
export const REVIEW_CHIPS: PromptChip[] = [
  {
    id: "suggest-improvements",
    label: "Suggest improvements",
    prompt:
      "Review the current Petri net and suggest a few improvements. Don't make changes yet — let me choose.",
  },
  {
    id: "review-completeness",
    label: "Review completeness",
    prompt:
      "Review the current Petri net for completeness. Anything implied by the domain that isn't modelled?",
  },
  {
    id: "explain-this-model",
    label: "Explain this model",
    prompt:
      "Explain this Petri net in plain terms — what the modelled process is, the role of each feature, etc.",
  },
];

/** One list for no chips, so the runtime's suggestions keep their identity. */
const noChips: PromptChip[] = [];

export const selectPromptChips = ({
  hasConversation,
  isNetEmpty,
  starterChips = noChips,
}: {
  hasConversation: boolean;
  isNetEmpty: boolean;
  starterChips?: PromptChip[];
}): PromptChip[] => {
  if (!isNetEmpty) {
    return REVIEW_CHIPS;
  }
  if (hasConversation) {
    return noChips;
  }

  return starterChips;
};
