import { Form } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import { isTypeScriptMetric } from "@hashintel/petrinaut-core";

import { useIsReadOnly } from "../../../../../../../react/editing/use-is-read-only";
import { usePetrinautMutations } from "../../../../../../../react/editing/use-petrinaut-mutations";
import { usePetrinautPresentation } from "../../../../../../presentation/presentation-context";
import { DescriptionField } from "../../description-field";
import { EntityIdField } from "../../entity-id-field";
import { useMetricPropertiesContext } from "../context";
import { MetricCodeSection } from "./code-section";

// the section fills the panel; the last row (Code) takes the remaining height
const metricFieldsStyle = css({
  paddingTop: "3",
  flex: "[1]",
  minHeight: "[0]",
  gridTemplateRows: "[auto auto minmax(0, 1fr)]",
});

export const MetricMainContent: React.FC = () => {
  const { metric } = useMetricPropertiesContext();
  const { updateMetric } = usePetrinautMutations();
  const presentation = usePetrinautPresentation();
  const isReadOnly = useIsReadOnly();
  // A metric written in TypeScript is shown as it was saved: none of it is edited.
  const isFrozen = isTypeScriptMetric(metric.code);

  return (
    <Form.Section className={metricFieldsStyle}>
      <EntityIdField kind="metric" id={metric.id} disabled={isFrozen} />

      <DescriptionField
        sourceId={metric.id}
        sourceValue={metric.description}
        onCommit={(description) =>
          updateMetric({ metricId: metric.id, update: { description } })
        }
        disabled={isReadOnly || isFrozen}
      />

      {presentation.showSourceCode && <MetricCodeSection />}
    </Form.Section>
  );
};
