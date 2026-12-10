import { REVIEW_CHIPS, type PromptChip } from "../../prompt-chips";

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
