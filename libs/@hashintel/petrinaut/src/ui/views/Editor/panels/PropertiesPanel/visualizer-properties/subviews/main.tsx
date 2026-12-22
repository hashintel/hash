import { Form } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { useEntityNames } from "../../../../../../../react/editing/use-entity-names";
import { usePetrinautMutations } from "../../../../../../../react/editing/use-petrinaut-mutations";
import { usePetrinautPresentation } from "../../../../../../presentation/presentation-context";
import { DeleteItemButton } from "../../delete-item-button";
import { DescriptionField } from "../../description-field";
import { DraftFieldInput } from "../../draft-field-input";
import { TitleField } from "../../title-field";
import { useVisualizerPropertiesContext } from "../context";
import { VisualizerCodeField } from "./code-field";

// A column that fills the panel: the section of fields keeps its own height,
// and Code, below it, takes the height left over.
const visualizerColumnStyle = css({
  display: "flex",
  flexDirection: "column",
  paddingTop: "3",
  flex: "[1]",
  minHeight: "[0]",
});

export const VisualizerMainContent: React.FC = () => {
  const { visualizer } = useVisualizerPropertiesContext();
  const { updateNetVisualizer } = usePetrinautMutations();
  const names = useEntityNames();
  const presentation = usePetrinautPresentation();

  return (
    <div className={visualizerColumnStyle}>
      <Form.Section>
        <DraftFieldInput
          label="Name"
          sourceId={visualizer.id}
          sourceValue={visualizer.name}
          validate={(value) =>
            names.validate({ kind: "visualizer" }, value, visualizer.id)
          }
          onCommit={(name) =>
            updateNetVisualizer({
              visualizerId: visualizer.id,
              update: { name },
            })
          }
          monospace
        />

        <TitleField
          sourceId={visualizer.id}
          sourceValue={visualizer.title}
          onCommit={(title) =>
            updateNetVisualizer({
              visualizerId: visualizer.id,
              update: { title },
            })
          }
        />

        <DescriptionField
          sourceId={visualizer.id}
          sourceValue={visualizer.description}
          onCommit={(description) =>
            updateNetVisualizer({
              visualizerId: visualizer.id,
              update: { description },
            })
          }
        />
      </Form.Section>

      {presentation.showSourceCode && <VisualizerCodeField />}
    </div>
  );
};

/** What the header adds: the visualizer's removal. */
export const VisualizerHeaderActions: React.FC = () => {
  const { visualizer } = useVisualizerPropertiesContext();
  const { removeNetVisualizer } = usePetrinautMutations();

  return (
    <DeleteItemButton
      label="Delete visualizer"
      onDelete={() => removeNetVisualizer({ visualizerId: visualizer.id })}
    />
  );
};
