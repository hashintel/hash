import { Form } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import { isTypeScriptMetric } from "@hashintel/petrinaut-core";

import { useEntityNames } from "../../../../../../../react/editing/use-entity-names";
import { useIsReadOnly } from "../../../../../../../react/editing/use-is-read-only";
import { useNameChangeEffects } from "../../../../../../../react/editing/use-name-change-effects";
import { usePetrinautMutations } from "../../../../../../../react/editing/use-petrinaut-mutations";
import { usePetrinautPresentation } from "../../../../../../presentation/presentation-context";
import { describeRenameEffects } from "../../describe-rename-effects";
import { DescriptionField } from "../../description-field";
import { DraftFieldInput } from "../../draft-field-input";
import { TitleField } from "../../title-field";
import { useMetricPropertiesContext } from "../context";
import { MetricCodeSection } from "./code-section";

// The section fills the panel, and its last row takes the height that is
// left: the expression of the metric, or its code.
const metricFieldsStyle = css({
  paddingTop: "3",
  flex: "[1]",
  minHeight: "[0]",
  gridTemplateRows: "[auto auto auto minmax(0, 1fr)]",
});

/** The fields of a metric: name, title, description, and its expression or its code. */
export const MetricMainContent: React.FC = () => {
  const { metric } = useMetricPropertiesContext();
  const { updateMetric } = usePetrinautMutations();
  const names = useEntityNames();
  const renameEffects = useNameChangeEffects();
  const presentation = usePetrinautPresentation();
  const isReadOnly = useIsReadOnly();
  // A metric written in TypeScript is shown, and none of it is edited.
  const isFrozen = isTypeScriptMetric(metric.code);

  return (
    <Form.Section className={metricFieldsStyle}>
      <DraftFieldInput
        label="Name"
        sourceId={metric.id}
        sourceValue={metric.name}
        validate={(value) =>
          names.validate({ kind: "metric" }, value, metric.id)
        }
        onCommit={(name) =>
          updateMetric({ metricId: metric.id, update: { name } })
        }
        describeDraft={(draft) => {
          const effects = renameEffects(
            { kind: "metric", id: metric.id, name: metric.name },
            draft,
          );
          return effects === null ? null : describeRenameEffects(effects);
        }}
        disabled={isFrozen}
        monospace
      />

      <TitleField
        sourceId={metric.id}
        sourceValue={metric.title}
        onCommit={(title) =>
          updateMetric({ metricId: metric.id, update: { title } })
        }
        disabled={isFrozen}
      />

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
