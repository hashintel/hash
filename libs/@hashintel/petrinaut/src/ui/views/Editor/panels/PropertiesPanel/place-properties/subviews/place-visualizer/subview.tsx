import { useEffect, useState } from "react";

import { Toggle, Tooltip } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import {
  DEFAULT_VISUALIZER_CODE,
  generateDefaultVisualizerCode,
  getDocumentUri,
} from "@hashintel/petrinaut-core";

import { useSDCPNState } from "../../../../../../../../react/document/sdcpn-context";
import { usePetrinautMutations } from "../../../../../../../../react/editing/use-petrinaut-mutations";
import { useStableCallback } from "../../../../../../../../react/shared/use-stable-callback";
import { useEditorActions } from "../../../../../../../../react/state/editor-context";
import { CodeEditor } from "../../../../../../../monaco/code-editor";
import { UI_MESSAGES } from "../../../../../shared/ui-messages";
import { useCodeAssistant } from "../../../code-assistant";
import { CodeTemplateMenu } from "../../../code-template-menu";
import { codeSectionStyle } from "../../../styles";
import { usePlacePropertiesContext } from "../../context";

import type { Color, Place } from "@hashintel/petrinaut-core";

const messageStyle = css({
  padding: "[12px]",
  textStyle: "xs",
  color: "neutral.fg.muted",
});

const headerActionsStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "1",
});

/** The code the visualizer of `place` starts from: over its type where it has one among `types`. */
const defaultVisualizerCode = (
  place: Pick<Place, "colorId">,
  types: readonly Color[],
): string => {
  const type = types.find(({ id }) => id === place.colorId);
  return type ? generateDefaultVisualizerCode(type) : DEFAULT_VISUALIZER_CODE;
};

export const PlaceVisualizerContent: React.FC = () => {
  const { place, types } = usePlacePropertiesContext();
  const assistant = useCodeAssistant({
    kind: "visualizer",
    label: `Visualizer of the place "${place.name}"`,
    template: () => defaultVisualizerCode(place, types),
  });
  const { updatePlace } = usePetrinautMutations();
  const readonly = useSDCPNState((document) => document.readonly);
  const { setVisualizerEditorFocus } = useEditorActions();
  const setFocus = useStableCallback(setVisualizerEditorFocus);
  const onFocus = useStableCallback(() => setFocus(place.id, true));
  const onBlur = useStableCallback(() => setFocus(place.id, false));

  const hasVisualizer = place.visualizerCode !== undefined;
  useEffect(
    () => () => setFocus(place.id, false),
    [place.id, hasVisualizer, setFocus],
  );

  if (!hasVisualizer) {
    return (
      <div className={messageStyle}>
        Enable the visualizer to define a custom token visualization for this
        place. Its Canvas preview opens while you edit the code.
      </div>
    );
  }

  return (
    <div className={codeSectionStyle}>
      <CodeEditor
        path={getDocumentUri("place-visualizer", place.id)}
        language="typescript"
        assistant={assistant}
        height="100%"
        value={place.visualizerCode}
        options={{ readOnly: readonly }}
        onEditorFocus={onFocus}
        onEditorBlur={onBlur}
        onChange={(value) =>
          updatePlace({
            placeId: place.id,
            update: { visualizerCode: value ?? "" },
          })
        }
      />
    </div>
  );
};

export const VisualizerHeaderAction: React.FC = () => {
  const { place, types } = usePlacePropertiesContext();
  const { updatePlace } = usePetrinautMutations();
  const isReadOnly = useSDCPNState((document) => document.readonly);

  // The panel's sections are mounted per place, so this is this place's code.
  const [savedVisualizerCode, setSavedVisualizerCode] = useState<string>();

  const hasVisualizer = place.visualizerCode !== undefined;

  return (
    <div className={headerActionsStyle}>
      <Tooltip
        content={UI_MESSAGES.READ_ONLY_MODE}
        disableTooltip={!isReadOnly}
      >
        <Toggle
          aria-label="Visualizer"
          size="sm"
          tone="success"
          value={hasVisualizer}
          disabled={isReadOnly}
          onChange={(checked) => {
            if (checked) {
              updatePlace({
                placeId: place.id,
                update: {
                  visualizerCode:
                    savedVisualizerCode ?? DEFAULT_VISUALIZER_CODE,
                },
              });
            } else {
              if (place.visualizerCode) {
                setSavedVisualizerCode(place.visualizerCode);
              }
              updatePlace({
                placeId: place.id,
                update: { visualizerCode: undefined },
              });
            }
          }}
        />
      </Tooltip>
      {hasVisualizer && (
        <CodeTemplateMenu
          path={getDocumentUri("place-visualizer", place.id)}
          disabled={isReadOnly}
          onLoadDefault={() =>
            updatePlace({
              placeId: place.id,
              update: { visualizerCode: defaultVisualizerCode(place, types) },
            })
          }
        />
      )}
    </div>
  );
};
