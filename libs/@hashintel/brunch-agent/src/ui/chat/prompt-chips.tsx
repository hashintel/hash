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
 * A chip a host offers: the prompt it sends, the label it shows, and an id of
 * the host's own, which the thread doesn't read.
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
 * The runtime's suggestions as chips, each sending its prompt as the composer
 * sends and clearing the draft, and a way to dismiss them.
 */
export const PromptChips = ({
  disabled = false,
  onDismiss,
}: PromptChipsProps) => (
  <div className={containerStyle}>
    <div className={railStyle} data-prompt-chips data-wrap>
      <ThreadPrimitive.Suggestions>
        {() => (
          <SuggestionPrimitive.Trigger send disabled={disabled} asChild>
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
