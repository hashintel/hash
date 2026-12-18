import { use } from "react";

import { Button, Form, Menu } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import { generateDefaultNetVisualizerCode } from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../../../../../../../react/document/active-net-context";
import { useEntityNames } from "../../../../../../../react/editing/use-entity-names";
import { useIsReadOnly } from "../../../../../../../react/editing/use-is-read-only";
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

const headerActionsStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "1",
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

/** What the header adds: the visualizer's options, and its removal. */
export const VisualizerHeaderActions: React.FC = () => {
  const { visualizer, isFirst } = useVisualizerPropertiesContext();
  const { activeNet, activeComponentId } = use(ActiveNetContext);
  const { updateNetVisualizer, removeNetVisualizer, moveNetVisualizer } =
    usePetrinautMutations();
  const isReadOnly = useIsReadOnly();

  return (
    <div className={headerActionsStyle}>
      <Menu
        trigger={
          <Button
            disabled={isReadOnly}
            aria-label="More options"
            tooltip="More options"
            variant="ghost"
            size="sm"
            iconName="ellipsisVertical"
          />
        }
        items={[
          {
            id: "load-default",
            text: "Load default template",
            onClick: () =>
              updateNetVisualizer({
                visualizerId: visualizer.id,
                update: {
                  code: generateDefaultNetVisualizerCode(
                    activeNet.places.map((place) => place.name),
                  ),
                },
              }),
          },
          {
            id: "move-first",
            // The first of a component's list is the one its instances draw
            // on their cards.
            text:
              activeComponentId === null
                ? "Move to first"
                : "Draw on instance cards",
            disabled: isFirst,
            onClick: () =>
              moveNetVisualizer({ visualizerId: visualizer.id, toIndex: 0 }),
          },
        ]}
      />
      <DeleteItemButton
        label="Delete visualizer"
        onDelete={() => removeNetVisualizer({ visualizerId: visualizer.id })}
      />
    </div>
  );
};
