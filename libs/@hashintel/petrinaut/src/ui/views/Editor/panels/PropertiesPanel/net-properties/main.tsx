import { Form, Select, TextInput, Tooltip } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import { use } from "react";

import { SDCPNContext } from "../../../../../../react/state/sdcpn-context";
import {
  isTimeUnit,
  TIME_UNITS,
  timeUnitLabels,
  useTimeUnit,
} from "../../../../../../react/state/time-unit-context";
import { useIsReadOnly } from "../../../../../../react/state/use-is-read-only";
import { VerticalSubViewsContainer } from "../../../../../components/sub-view/vertical/vertical-sub-views-container";
import { NetIcon } from "../../../../../constants/entity-icons";
import { UI_MESSAGES } from "../../../../../constants/ui-messages";

import type { SubView } from "../../../../../components/sub-view/types";

const containerStyle = css({
  display: "flex",
  flexDirection: "column",
  height: "[100%]",
  minHeight: "[0]",
});

const fieldsSectionStyle = css({
  paddingY: "3",
});

const noteStyle = css({
  fontSize: "xs",
  color: "neutral.s90",
  lineHeight: "[1.4]",
});

const warningStyle = css({
  fontSize: "xs",
  color: "orange.s100",
  lineHeight: "[1.4]",
});

/**
 * PROTOTYPE. The net's own properties: its title and the real-world unit its
 * rates and durations are written in. The unit is a label the UI shows on
 * inputs, tables and chart axes; the simulation does not read it.
 */
const NetMainContent: React.FC = () => {
  const { title, setTitle, titleEditable, petriNetDefinition } =
    use(SDCPNContext);
  const { unit, setUnit } = useTimeUnit();
  const isDisabled = useIsReadOnly();
  const readOnlyTooltip = isDisabled ? UI_MESSAGES.READ_ONLY_MODE : undefined;
  const hasTimedContent =
    petriNetDefinition.transitions.length > 0 ||
    petriNetDefinition.parameters.length > 0;
  const labels = timeUnitLabels(unit);

  return (
    <Form.Section className={fieldsSectionStyle}>
      <Form.Field
        label="Title"
        size="sm"
        disabled={isDisabled || !titleEditable}
      >
        <Tooltip content={readOnlyTooltip ?? ""} disableTooltip={!isDisabled}>
          <TextInput
            value={title}
            onChange={setTitle}
            disabled={isDisabled || !titleEditable}
            size="sm"
          />
        </Tooltip>
      </Form.Field>

      <Form.Field
        label="Time unit"
        size="sm"
        disabled={isDisabled}
        as="legend"
        descriptionBottom={
          <span className={hasTimedContent ? warningStyle : noteStyle}>
            {hasTimedContent
              ? `This net already has ${petriNetDefinition.transitions.length} transitions and ${petriNetDefinition.parameters.length} parameters. Changing the unit keeps every number and changes what it means.`
              : "Changing the unit keeps every number and changes what it means."}
          </span>
        }
      >
        <Select
          aria-label="Time unit"
          required
          size="sm"
          value={unit}
          disabled={isDisabled}
          onChange={(next) => {
            if (isTimeUnit(next)) {
              setUnit(next);
            }
          }}
          items={TIME_UNITS.map((candidate) => ({
            value: candidate,
            text: candidate,
          }))}
        />
      </Form.Field>

      <span className={noteStyle} data-time-unit-summary>
        Every rate and duration in this net is written in {labels.plural}.
      </span>
    </Form.Section>
  );
};

const netMainContentSubView: SubView = {
  id: "net-main-content",
  title: "Net",
  icon: NetIcon,
  main: true,
  component: NetMainContent,
};

const subViews: SubView[] = [netMainContentSubView];

export const NetProperties: React.FC = () => (
  <div className={containerStyle}>
    <VerticalSubViewsContainer
      name="net-properties"
      subViews={subViews}
      layout="flow"
    />
  </div>
);
