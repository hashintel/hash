import { useRef } from "react";

import { Button, Icon, Menu } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { useSDCPNState } from "../../../../../../react/document/sdcpn-context";
import { useAddOpenNetVisualizer } from "../../../../../../react/editing/use-add-open-net-visualizer";
import { usePetrinautMutations } from "../../../../../../react/editing/use-petrinaut-mutations";
import {
  useEditorActions,
  useEditorState,
} from "../../../../../../react/state/editor-context";
import { useOpenNetVisualizerList } from "../../../../../../react/state/use-open-net-visualizers";
import { useVisualizerPlugins } from "../../../../../plugins/visualizer-plugins";
import { usePetrinautPresentation } from "../../../../../presentation/presentation-context";
import { focusLands } from "../../../../../worksheet/focus-flow";
import { useFocusStops } from "../../../../../worksheet/use-focus-stops";
import { UI_MESSAGES } from "../../../shared/ui-messages";
import { RowActionCell } from "./row-action-cell";
import {
  codeNameStyle,
  iconStyle,
  itemStyle,
  listStyle,
  nameStyle,
  titleLineStyle,
} from "./row-list-styles";

import type { VisualizerPluginChoice } from "../../../../../../react/editing/use-add-open-net-visualizer";
import type {
  FocusStop,
  FocusStopTarget,
} from "../../../../../worksheet/use-focus-stops";

const emptyStyle = css({
  textStyle: "xs",
  color: "neutral.s85",
});

/**
 * Adds a visualizer to the open net and opens it: its code is what there is
 * to write next. A simulation does not read a visualizer's code, so only a
 * document the host made read-only refuses the button.
 *
 * Where a running plugin draws visualizers, the button opens a menu of who
 * draws the new one: the editor, or one of those plugins.
 */
export const VisualizersHeaderAction: React.FC = () => {
  const readonly = useSDCPNState((document) => document.readonly);
  const addVisualizer = useAddOpenNetVisualizer();
  const plugins = useVisualizerPlugins();
  const { selectItem } = useEditorActions();

  const add = (drawnBy?: VisualizerPluginChoice) => {
    const id = addVisualizer(drawnBy);
    if (id !== null) {
      selectItem({ type: "visualizer", id });
    }
  };
  const button = (
    <Button
      aria-label="Add visualizer"
      size="xs"
      variant="ghost"
      iconName="plus"
      disabled={readonly}
      tooltip={readonly ? UI_MESSAGES.READ_ONLY_MODE : "Add visualizer"}
      onClick={plugins.length === 0 ? () => add() : undefined}
    />
  );

  return plugins.length === 0 ? (
    button
  ) : (
    <Menu
      trigger={button}
      items={[
        { id: "editor", text: "Drawn by the editor", onClick: () => add() },
        ...plugins.map(({ id, name, template }) => ({
          id: `plugin:${id}`,
          text: `Drawn by ${name}`,
          onClick: () => add({ plugin: id, code: template }),
        })),
      ]}
    />
  );
};

const targetKey = (target: FocusStopTarget): string =>
  `${target.stopId}:${target.column}`;

/**
 * The visualizers of the open net, the root net's or a component's, in the
 * order the net holds them. A row opens its visualizer: the properties panel
 * shows its name and its code, and its picture takes the place of the canvas.
 */
export const VisualizersList: React.FC = () => {
  const presentation = usePetrinautPresentation();
  const visualizers = useOpenNetVisualizerList();
  const readonly = useSDCPNState((document) => document.readonly);
  const { removeNetVisualizer } = usePetrinautMutations();
  const { selectItem } = useEditorActions();
  const selection = useEditorState((editor) => editor.selection);
  const targets = useRef<Map<string, HTMLElement>>(new Map());
  const mutationActionsVisible = presentation.showMutationActions;

  const stops: FocusStop[] = visualizers.map(({ id }) => ({ id, kind: "row" }));

  const {
    onKeyDown: onStopsKeyDown,
    onFocusTarget,
    tabIndexFor,
    attach,
  } = useFocusStops({
    stops,
    // Column 0 is the row, column 1 its delete button.
    columnCount: 2,
    focusTarget: (target) => focusLands(targets.current.get(targetKey(target))),
  });

  const registerTarget =
    (target: FocusStopTarget) => (element: HTMLElement | null) => {
      if (element) {
        targets.current.set(targetKey(target), element);
      } else {
        targets.current.delete(targetKey(target));
      }
    };

  if (visualizers.length === 0) {
    return (
      <div className={emptyStyle}>
        No visualizer yet. One draws the whole state of this net in a picture of
        your own.
      </div>
    );
  }

  const onRowKeyDown =
    (stopId: string): React.KeyboardEventHandler =>
    (event) => {
      if (event.key === "Enter" || event.key === " ") {
        event.preventDefault();
        event.stopPropagation();
        selectItem({ type: "visualizer", id: stopId });
        return;
      }
      if (
        (event.key === "Delete" || event.key === "Backspace") &&
        !readonly &&
        // A keyboard delete is a mutation, so a presentation that hides the
        // delete button has to refuse the shortcut too.
        mutationActionsVisible
      ) {
        event.preventDefault();
        event.stopPropagation();
        // Focus a neighbour before the row unmounts, so arrows keep working.
        const index = stops.findIndex((stop) => stop.id === stopId);
        const neighbour = stops[index + 1] ?? stops[index - 1];
        if (neighbour) {
          focusLands(
            targets.current.get(targetKey({ stopId: neighbour.id, column: 0 })),
          );
        }
        removeNetVisualizer({ visualizerId: stopId });
        return;
      }
      onStopsKeyDown({ stopId, column: 0 })(event);
    };

  return (
    <div
      ref={attach}
      className={listStyle}
      role="listbox"
      aria-label="Visualizers"
    >
      {visualizers.map((visualizer) => {
        const rowTarget: FocusStopTarget = { stopId: visualizer.id, column: 0 };
        const deleteTarget: FocusStopTarget = {
          stopId: visualizer.id,
          column: 1,
        };
        const isOpen = selection.has(visualizer.id);
        return (
          <div
            key={visualizer.id}
            ref={registerTarget(rowTarget)}
            className={itemStyle({ active: isOpen })}
            onClick={() =>
              selectItem({ type: "visualizer", id: visualizer.id })
            }
            onFocus={(event) => {
              // Focus bubbles: the row's button reports its own position.
              if (event.target === event.currentTarget) {
                onFocusTarget(rowTarget);
              }
            }}
            onKeyDown={onRowKeyDown(visualizer.id)}
            role="option"
            aria-selected={isOpen}
            tabIndex={tabIndexFor(rowTarget)}
          >
            <span className={iconStyle}>
              <Icon name="image" size="xs" />
            </span>
            {visualizer.title === undefined ? (
              <span className={nameStyle}>{visualizer.name}</span>
            ) : (
              <span className={nameStyle}>
                <span className={titleLineStyle}>{visualizer.title}</span>
                <span className={codeNameStyle}>{visualizer.name}</span>
              </span>
            )}
            {mutationActionsVisible && (
              <RowActionCell
                registerButton={registerTarget(deleteTarget)}
                onArrowKeyDown={onStopsKeyDown(deleteTarget)}
                onButtonFocus={() => onFocusTarget(deleteTarget)}
              >
                <Button
                  aria-label="Delete visualizer"
                  size="xs"
                  variant="ghost"
                  tone="error"
                  iconName="trash"
                  disabled={readonly}
                  tooltip={
                    readonly ? UI_MESSAGES.READ_ONLY_MODE : "Delete visualizer"
                  }
                  onClick={(event) => {
                    event.stopPropagation();
                    removeNetVisualizer({ visualizerId: visualizer.id });
                  }}
                />
              </RowActionCell>
            )}
          </div>
        );
      })}
    </div>
  );
};
