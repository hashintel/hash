/**
 * Prompt chips: the runtime's suggestions, drawn on the design system's chip.
 * The host gives its chips to `ConversationRuntimeProvider` as suggestions;
 * which chips it offers, their dismissal, and when they are suppressed stay
 * the host's.
 */

import { SuggestionPrimitive, ThreadPrimitive } from "@assistant-ui/react";

import { Button, Chip } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import type { ThreadSuggestion } from "@assistant-ui/react";

/**
 * A chip a host offers: the prompt it sends, the label it shows, and an id
 * the host keys it by.
 */
export type PromptChip = {
  id: string;
  label: string;
} & Pick<ThreadSuggestion, "prompt">;

/** A chip as the runtime's suggestion: its label is the suggestion's title. */
export const suggestionOf = ({
  label,
  prompt,
}: PromptChip): ThreadSuggestion => ({
  title: label,
  prompt,
});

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

const containerStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "1",
  minWidth: "[0]",
});

const railStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "1.5",
  flex: "[1]",
  minWidth: "[0]",
  flexWrap: "wrap",
});

const chipStyle = css({
  flexShrink: 0,
  _disabled: {
    opacity: "[0.5]",
    pointerEvents: "none",
  },
});

const dismissStyle = css({
  flexShrink: 0,
  color: "neutral.s80",
  _hover: {
    color: "neutral.s110",
  },
});

export type PromptChipsProps = {
  /** No chip sends; assistant-ui also disables them while it can't send. */
  readonly disabled?: boolean;
  readonly onDismiss: () => void;
};

/**
 * The runtime's suggestions as chips, each sending its prompt as a message on
 * click and leaving the composer's draft alone, and a way to dismiss them.
 */
export const PromptChips = ({
  disabled = false,
  onDismiss,
}: PromptChipsProps) => (
  <div className={containerStyle}>
    <div className={railStyle} data-prompt-chips data-wrap>
      <ThreadPrimitive.Suggestions>
        {() => (
          <SuggestionPrimitive.Trigger
            send
            clearComposer={false}
            disabled={disabled}
            asChild
          >
            <Chip className={chipStyle} variant="soft" shape="round">
              <SuggestionPrimitive.Title />
            </Chip>
          </SuggestionPrimitive.Trigger>
        )}
      </ThreadPrimitive.Suggestions>
    </div>
    <Button
      className={dismissStyle}
      size="xs"
      variant="ghost"
      tone="neutral"
      iconName="close"
      aria-label="Dismiss quick actions"
      onClick={onDismiss}
      tooltip="Dismiss quick actions"
    />
  </div>
);
