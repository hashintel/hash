import { Form, TextInput } from "@hashintel/ds-components";

import { useIsReadOnly } from "../../../../../react/editing/use-is-read-only";
import { useDraftField } from "../../../../shared/use-draft-field";
import { PropertyValue } from "./property-value";

interface TitleFieldProps {
  /** Stable identifier of the entity owning this field; switching it discards stale drafts. */
  sourceId: string;
  /** Current canonical title. */
  sourceValue: string | undefined;
  /** Called on blur when the trimmed draft differs from `sourceValue`; an empty draft passes `undefined`. */
  onCommit: (title: string | undefined) => void;
  disabled?: boolean;
}

/**
 * The optional free text readers see in place of an entity's name, bound to a
 * {@link useDraftField} draft. Code never reads a title, so any text is one,
 * and an empty field leaves the entity without a title.
 */
export const TitleField: React.FC<TitleFieldProps> = ({
  sourceId,
  sourceValue,
  onCommit,
  disabled = false,
}) => {
  const canonicalValue = sourceValue ?? "";
  const field = useDraftField({ sourceId, sourceValue: canonicalValue });
  const isReadOnly = useIsReadOnly();

  return (
    <Form.Field label="Title" size="sm" disabled={disabled && !isReadOnly}>
      <PropertyValue text={sourceValue} emptyText="No title">
        <TextInput
          value={field.value}
          size="sm"
          onChange={field.setValue}
          onBlur={() => {
            const title = field.value.trim();
            if (title !== field.value) {
              field.setValue(title);
            }
            if (title !== canonicalValue) {
              onCommit(title === "" ? undefined : title);
            }
          }}
          disabled={disabled}
        />
      </PropertyValue>
    </Form.Field>
  );
};
