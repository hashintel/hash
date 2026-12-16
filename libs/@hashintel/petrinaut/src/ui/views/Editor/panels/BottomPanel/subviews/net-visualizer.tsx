import { use, useId, useRef, useState } from "react";
import {
  Panel,
  type Layout,
  type LayoutChangedMeta,
} from "react-resizable-panels";

import { Button, Form, Menu, Popover } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import {
  generateDefaultNetVisualizerCode,
  getDocumentUri,
} from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../../../../../../react/document/active-net-context";
import { useSDCPNState } from "../../../../../../react/document/sdcpn-context";
import { useAddOpenNetVisualizer } from "../../../../../../react/editing/use-add-open-net-visualizer";
import { useEntityNames } from "../../../../../../react/editing/use-entity-names";
import { usePetrinautMutations } from "../../../../../../react/editing/use-petrinaut-mutations";
import { ReadOnlyReasonContext } from "../../../../../../react/editing/use-read-only-reason";
import { useOpenNetVisualizers } from "../../../../../../react/state/use-open-net-visualizers";
import { useUserSettingsFields } from "../../../../../../react/state/user-settings-context";
import { CodeEditor } from "../../../../../monaco/code-editor";
import { EdgeSeparator } from "../../../../../resize/edge-separator";
import { grabSize } from "../../../../../resize/edge-separator-style";
import { ResizeGroup } from "../../../../../resize/resize-group";
import { DescriptionField } from "../../PropertiesPanel/description-field";
import { DraftFieldInput } from "../../PropertiesPanel/draft-field-input";
import { TitleField } from "../../PropertiesPanel/title-field";
import { NetVisualizerPicker } from "./net-visualizer-picker";
import { OpenNetPicture } from "./open-net-picture";

import type { NetVisualizer } from "@hashintel/petrinaut-core";

const layoutStyle = css({
  minHeight: "[0]",
  padding: "[0 6px 6px]",
});

// The separator's strip shows from two pixels left of its line to three
// right of it. The panes end four pixels left and five right of the line, so
// the strip is in the middle of the gap between them, over neither.
const editorPaneStyle = css({
  display: "flex",
  flexDirection: "column",
  paddingRight: "[4px]",
});

const picturePaneStyle = css({
  paddingLeft: "[5px]",
});

/** The narrowest the code and the picture get, in pixels. */
const minEditorWidth = 240;
const minPictureWidth = 160;

const emptyStyle = css({
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: "[8px]",
  padding: "[12px]",
  fontSize: "xs",
  color: "neutral.fg.muted",
  lineHeight: "[1.5]",
});

const headerActionsStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "1",
});

const detailsStyle = css({
  width: "[280px]",
});

/**
 * The Visualizer tab: the visualizers of the open net, one shown at a time
 * as the code that draws the net's whole state and the picture it gives. The
 * open net is the root net or a component, whose first visualizer is also
 * drawn on the cards of its instances.
 *
 * The line between the code and the picture can be dragged. The share of the
 * width the picture takes is a saved setting, so the tab opens as it was
 * left.
 */
export const NetVisualizerContent: React.FC = () => {
  const { activeComponentId } = use(ActiveNetContext);
  const { shown } = useOpenNetVisualizers();
  const readonly = useSDCPNState((document) => document.readonly);
  const { updateNetVisualizer } = usePetrinautMutations();
  const addVisualizer = useAddOpenNetVisualizer();
  const { visualizerPictureShare, setVisualizerPictureShare } =
    useUserSettingsFields(
      "visualizerPictureShare",
      "setVisualizerPictureShare",
    );
  const pictureId = useId();

  /**
   * A drag ends: the share is saved. A layout the library changed by itself,
   * as when the panel gets too narrow for both panes, is not what the user
   * chose.
   */
  const saveShare = (
    layout: Layout,
    { isUserInteraction }: LayoutChangedMeta,
  ) => {
    const share = layout[pictureId];
    if (isUserInteraction && share !== undefined) {
      setVisualizerPictureShare(Math.round(share * 10) / 10);
    }
  };

  if (!shown) {
    return (
      <div className={emptyStyle}>
        {activeComponentId === null
          ? "A visualizer draws the whole state of this net: every place, with its tokens, in one picture. A net can have several."
          : "A visualizer draws the whole state of this component in one picture. A component can have several, and each of its instances shows the first on its card."}
        <Button
          variant="subtle"
          tone="neutral"
          size="xs"
          disabled={readonly}
          onClick={addVisualizer}
        >
          Add a visualizer
        </Button>
      </div>
    );
  }

  return (
    <ResizeGroup
      className={layoutStyle}
      resizeTargetMinimumSize={grabSize}
      onLayoutChanged={saveShare}
    >
      <Panel
        className={editorPaneStyle}
        style={{ overflow: "hidden" }}
        minSize={minEditorWidth}
      >
        <CodeEditor
          path={getDocumentUri("net-visualizer", shown.id)}
          language="typescript"
          height="100%"
          value={shown.code}
          options={{ readOnly: readonly }}
          onChange={(value) =>
            updateNetVisualizer({
              visualizerId: shown.id,
              update: { code: value ?? "" },
            })
          }
        />
      </Panel>
      <EdgeSeparator edge="left" label="Resize the picture" />
      <Panel
        id={pictureId}
        className={picturePaneStyle}
        style={{ overflow: "hidden" }}
        defaultSize={`${visualizerPictureShare}%`}
        minSize={minPictureWidth}
      >
        <OpenNetPicture visualizer={shown} />
      </Panel>
    </ResizeGroup>
  );
};

/**
 * The name, the title and the description of one visualizer. A simulation
 * does not read them, so its fields stay editable during a run: only a
 * document the host made read-only shows them as text.
 */
const NetVisualizerDetails: React.FC<{ visualizer: NetVisualizer }> = ({
  visualizer,
}) => {
  const { updateNetVisualizer } = usePetrinautMutations();
  const names = useEntityNames();
  const readonly = useSDCPNState((document) => document.readonly);

  return (
    <Popover.Container className={detailsStyle}>
      <Popover.Header title="Visualizer" />
      <Popover.Body>
        <ReadOnlyReasonContext
          value={readonly ? { kind: "host-readonly" } : null}
        >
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
        </ReadOnlyReasonContext>
      </Popover.Body>
    </Popover.Container>
  );
};

/**
 * What the Visualizer tab adds to the panel's header: the visualizer shown,
 * one more, and for the one shown its details and its options.
 */
export const NetVisualizerHeaderAction: React.FC = () => {
  const { activeNet, activeComponentId } = use(ActiveNetContext);
  const { visualizers, shown } = useOpenNetVisualizers();
  const readonly = useSDCPNState((document) => document.readonly);
  const { updateNetVisualizer, removeNetVisualizer, moveNetVisualizer } =
    usePetrinautMutations();
  const addVisualizer = useAddOpenNetVisualizer();
  const detailsRef = useRef<HTMLButtonElement>(null);
  // The details stay with the visualizer they were opened for: another one
  // picked closes them.
  const [detailsOfId, setDetailsOfId] = useState<string | null>(null);

  return (
    <div className={headerActionsStyle}>
      <NetVisualizerPicker />
      {shown ? (
        <>
          <Button
            ref={detailsRef}
            size="xs"
            variant="ghost"
            aria-label="Name and describe the visualizer"
            tooltip="Name and describe"
            iconName="pencil"
            onClick={() =>
              setDetailsOfId((openFor) =>
                openFor === shown.id ? null : shown.id,
              )
            }
          />
          {detailsOfId === shown.id ? (
            <Popover
              triggerRef={detailsRef}
              position="bottom-end"
              onClose={() => setDetailsOfId(null)}
            >
              <NetVisualizerDetails visualizer={shown} />
            </Popover>
          ) : null}
        </>
      ) : null}
      <Button
        size="xs"
        variant="ghost"
        aria-label="Add a visualizer"
        tooltip="Add a visualizer"
        iconName="plus"
        disabled={readonly}
        onClick={addVisualizer}
      />
      {shown ? (
        <Menu
          trigger={
            <Button
              disabled={readonly}
              aria-label="More options"
              tooltip="More options"
              variant="ghost"
              size="xs"
              iconName="ellipsisVertical"
            />
          }
          items={[
            {
              id: "load-default",
              text: "Load default template",
              onClick: () =>
                updateNetVisualizer({
                  visualizerId: shown.id,
                  update: {
                    code: generateDefaultNetVisualizerCode(
                      activeNet.places.map((place) => place.name),
                    ),
                  },
                }),
            },
            {
              id: "move-first",
              // The first of a component's list is the one its instances
              // draw on their cards.
              text:
                activeComponentId === null
                  ? "Move to first"
                  : "Draw on instance cards",
              disabled: visualizers[0]?.id === shown.id,
              onClick: () =>
                moveNetVisualizer({ visualizerId: shown.id, toIndex: 0 }),
            },
            {
              id: "remove",
              text: "Remove visualizer",
              onClick: () => removeNetVisualizer({ visualizerId: shown.id }),
            },
          ]}
        />
      ) : null}
    </div>
  );
};
