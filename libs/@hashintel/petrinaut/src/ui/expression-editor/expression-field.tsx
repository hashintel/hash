import {
  SegmentedControl,
  Select,
  type SegmentedControlItem,
} from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { useUserSettingsFields } from "../../react/state/user-settings-context";
import { ExpressionEditor } from "./expression-editor";
import { classicDesign } from "./expression-editor/design";
import { blockDesign } from "./expression-editor/designs/block";
import { inlineDesign } from "./expression-editor/designs/inline";
import { expressionFieldVersions } from "./expression-field-versions";
import { SlotExpressionEditor } from "./slot-expression-editor";

import type { ExpressionDialect } from "@hashintel/petrinaut-core";
import type { ComponentProps } from "react";

const designs = {
  classic: classicDesign,
  inline: inlineDesign,
  block: blockDesign,
} as const;

/**
 * The expression field in the version the user settings name. The slot
 * editor writes only: a field that is read-only shows the text in the first
 * version, and so does one with an assistant asked to write it.
 */
export const ExpressionField: React.FC<
  Omit<ComponentProps<typeof ExpressionEditor>, "design">
> = (props) => {
  const { expressionField } = useUserSettingsFields("expressionField");

  if (expressionField === "slots") {
    if (!props.readOnly) {
      const { readOnly: _readOnly, assistant: _assistant, ...written } = props;
      return <SlotExpressionEditor {...written} />;
    }
    return <ExpressionEditor {...props} />;
  }
  // Each version is a field of its own: one is not turned into another.
  return (
    <ExpressionEditor
      key={expressionField}
      {...props}
      design={designs[expressionField]}
    />
  );
};

const switchesStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
});

const dialects: SegmentedControlItem<ExpressionDialect>[] = [
  { value: "formula", label: "Formula" },
  { value: "fluent", label: "Fluent" },
];

/**
 * The switches above an expression field: the style the text is written in,
 * and the version of the field, which is a setting of the editor.
 */
export const ExpressionFieldSwitches: React.FC<{
  dialect: ExpressionDialect;
  onDialectChange: (dialect: ExpressionDialect) => void;
  disabled?: boolean;
}> = ({ dialect, onDialectChange, disabled = false }) => {
  const { expressionField, setExpressionField } = useUserSettingsFields(
    "expressionField",
    "setExpressionField",
  );

  return (
    <div className={switchesStyle}>
      <Select
        aria-label="Version of the expression field"
        size="xs"
        width="fitContent"
        required
        value={expressionField}
        onChange={setExpressionField}
        items={expressionFieldVersions}
      />
      <SegmentedControl
        aria-label="Write the expression as"
        size="xxs"
        value={dialect}
        items={dialects}
        disabled={disabled}
        onChange={onDialectChange}
      />
    </div>
  );
};
