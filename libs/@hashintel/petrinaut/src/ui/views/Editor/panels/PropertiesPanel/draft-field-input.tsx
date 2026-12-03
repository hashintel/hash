import { useDeferredValue, useState } from "react";

import { Form, TextInput, Tooltip } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { useIsReadOnly } from "../../../../../react/editing/use-is-read-only";
import { useUserSettings } from "../../../../../react/state/user-settings-context";
import { useDraftField } from "../../../../shared/use-draft-field";
import { PropertyValue } from "./property-value";

type ValidationResult =
  | { valid: true; name: string }
  | { valid: false; error: string };

interface DraftFieldInputProps {
  /** Field label, rendered via Form.Field and connected to the input. */
  label: string;
  /** Stable identifier of the entity owning this field; switching it discards stale drafts. */
  sourceId: string;
  /** Current canonical value. */
  sourceValue: string;
  /** Returns success + normalized name, or failure + error message. */
  validate: (draft: string) => ValidationResult;
  /** Called on blur when validation passes AND the normalized name differs from `sourceValue`. */
  onCommit: (name: string) => void;
  disabled?: boolean;
  monospace?: boolean;
  /** Tooltip shown when hovering the input itself (eg. a read-only hint). */
  tooltip?: string;
  /**
   * What committing a draft would do, in one line, or null where there is
   * nothing to say. The line shows under the input while the input has
   * focus. It floats, so nothing around the field moves.
   */
  describeDraft?: (draft: string) => string | null;
}

const monospaceInputStyle = css({
  "& input": {
    fontFamily: "mono",
  },
});

/** What the note of a draft is placed against. */
const draftNoteAnchorStyle = css({
  position: "relative",
});

const draftNoteStyle = css({
  position: "absolute",
  top: "[calc(100% + 4px)]",
  left: "[0]",
  zIndex: "[1]",
  maxWidth: "[100%]",
  paddingX: "2",
  paddingY: "1",
  borderRadius: "md",
  backgroundColor: "neutral.s00",
  border: "[1px solid {colors.neutral.bd.subtle}]",
  boxShadow: "[0 2px 8px rgba(0, 0, 0, 0.12)]",
  fontSize: "xs",
  lineHeight: "[1.4]",
  color: "neutral.fg.body",
  // The note is read, never clicked: a click goes to the field under it.
  pointerEvents: "none",
  "&[data-animated='true']": {
    transition: "[opacity 120ms ease-out, transform 120ms ease-out]",
    "@starting-style": { opacity: "[0]", transform: "[translateY(-3px)]" },
    "@media (prefers-reduced-motion: reduce)": {
      transition: "[none]",
    },
  },
});

/**
 * Labelled text input bound to a {@link useDraftField} draft. Renders a
 * Form.Field around the input, runs the validator on blur, surfaces the
 * validation error via the field's error slot, and commits only when the
 * normalized value actually changes. While the input has focus, a note under
 * it says what the draft would do, where `describeDraft` has something to
 * say.
 */
export const DraftFieldInput: React.FC<DraftFieldInputProps> = ({
  label,
  sourceId,
  sourceValue,
  validate,
  onCommit,
  disabled = false,
  monospace = false,
  tooltip,
  describeDraft,
}) => {
  const field = useDraftField({ sourceId, sourceValue });
  const isReadOnly = useIsReadOnly();
  const showAnimations = useUserSettings((settings) => settings.showAnimations);
  const [hasFocus, setHasFocus] = useState(false);
  // Describing a draft may read the whole document, so the note trails the
  // typing and never holds a keystroke back.
  const describedDraft = useDeferredValue(field.value);
  const draftNote =
    hasFocus && !isReadOnly && describeDraft
      ? describeDraft(describedDraft)
      : null;

  return (
    <Form.Field
      label={label}
      size="sm"
      // A read-only field is not a disabled one: its label describes a value
      // the reader can read, so it keeps full contrast.
      disabled={disabled && !isReadOnly}
      // The error belongs to a draft the reader cannot see; showing it beside
      // the canonical value would contradict the value itself.
      errors={!isReadOnly && field.error ? [field.error] : undefined}
    >
      <PropertyValue text={sourceValue}>
        <div className={draftNoteAnchorStyle}>
          <Tooltip content={tooltip ?? ""} disableTooltip={!tooltip}>
            <TextInput
              value={field.value}
              size="sm"
              className={monospace ? monospaceInputStyle : undefined}
              onChange={(value) => {
                field.setValue(value);
                if (field.error) {
                  field.setError(null);
                }
              }}
              onFocus={() => setHasFocus(true)}
              onBlur={() => {
                setHasFocus(false);
                const result = validate(field.value);

                if (!result.valid) {
                  field.setError(result.error);
                  return;
                }

                field.setError(null);
                if (result.name !== sourceValue) {
                  onCommit(result.name);
                }
              }}
              disabled={disabled}
              invalid={!!field.error}
            />
          </Tooltip>
          {draftNote === null ? null : (
            <div
              role="status"
              className={draftNoteStyle}
              data-animated={showAnimations}
            >
              {draftNote}
            </div>
          )}
        </div>
      </PropertyValue>
    </Form.Field>
  );
};
