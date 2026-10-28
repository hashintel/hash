import { Form, Select, TextInput, Tooltip } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import {
  validateDisplayName,
  validateVariableName,
} from "@hashintel/petrinaut-core";

import {
  isParameterMeasure,
  PARAMETER_MEASURE_LABELS,
  PARAMETER_MEASURES,
  parameterUnitSuffix,
  useTimeUnit,
} from "../../../../../../../react/state/time-unit-context";
import { useIsReadOnly } from "../../../../../../../react/state/use-is-read-only";
import { DraftFieldInput } from "../../../../../../components/draft-field-input";
import { ParameterIcon } from "../../../../../../constants/entity-icons";
import { UI_MESSAGES } from "../../../../../../constants/ui-messages";
import { useParameterPropertiesContext } from "../context";

import type { SubView } from "../../../../../../components/sub-view/types";

const fieldsSectionStyle = css({
  paddingY: "3",
});

const ParameterMainContent: React.FC = () => {
  const { parameter, updateParameter } = useParameterPropertiesContext();
  const isDisabled = useIsReadOnly();
  // PROTOTYPE: what the parameter measures lives in the time-unit context,
  // not the model; it only decides the unit shown after the value.
  const { unit, measureOf, setMeasure } = useTimeUnit();
  const measure = measureOf(parameter.id);
  const unitSuffix = parameterUnitSuffix(measure, unit);

  const handleUpdateDefaultValue = (defaultValue: string) => {
    updateParameter({
      parameterId: parameter.id,
      update: { defaultValue },
    });
  };

  const readOnlyTooltip = isDisabled ? UI_MESSAGES.READ_ONLY_MODE : undefined;

  return (
    <Form.Section className={fieldsSectionStyle}>
      <DraftFieldInput
        label="Name"
        sourceId={parameter.id}
        sourceValue={parameter.name}
        validate={validateDisplayName}
        onCommit={(name) =>
          updateParameter({
            parameterId: parameter.id,
            update: { name },
          })
        }
        disabled={isDisabled}
        tooltip={readOnlyTooltip}
      />

      <DraftFieldInput
        label="Variable Name"
        sourceId={parameter.id}
        sourceValue={parameter.variableName}
        validate={validateVariableName}
        onCommit={(variableName) =>
          updateParameter({
            parameterId: parameter.id,
            update: { variableName },
          })
        }
        disabled={isDisabled}
        monospace
        tooltip={readOnlyTooltip}
      />

      <Form.Field
        label="Measures"
        size="sm"
        disabled={isDisabled}
        as="legend"
        description="Time and rate parameters show the net's time unit after their value."
      >
        <Select
          aria-label="Measures"
          required
          size="sm"
          value={measure}
          disabled={isDisabled}
          onChange={(next) => {
            if (isParameterMeasure(next)) {
              setMeasure(parameter.id, next);
            }
          }}
          items={PARAMETER_MEASURES.map((candidate) => ({
            value: candidate,
            text: PARAMETER_MEASURE_LABELS[candidate],
          }))}
        />
      </Form.Field>

      <Form.Field label="Default Value" size="sm" disabled={isDisabled}>
        <Tooltip content={readOnlyTooltip ?? ""} disableTooltip={!isDisabled}>
          <TextInput
            value={parameter.defaultValue}
            onChange={handleUpdateDefaultValue}
            disabled={isDisabled}
            size="sm"
            suffix={
              unitSuffix === null
                ? undefined
                : { text: unitSuffix, variant: "subtle" }
            }
          />
        </Tooltip>
      </Form.Field>
    </Form.Section>
  );
};

export const parameterMainContentSubView: SubView = {
  id: "parameter-main-content",
  title: "Parameter",
  icon: ParameterIcon,
  main: true,
  component: ParameterMainContent,
};
