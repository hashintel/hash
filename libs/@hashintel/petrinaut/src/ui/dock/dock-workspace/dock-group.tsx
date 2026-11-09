import { Button } from "@hashintel/ds-components";

import { usePetrinautPresentation } from "../../views/shared/presentation-context";
import { useDock } from "../dock-context";
import {
  availableViewIds,
  shownViewId,
  type DockGroup,
  type DockSide,
} from "../dock-layout";
import { useDockDrag } from "./dock-drag-context";
import {
  groupContentStyle,
  groupHeaderStyle,
  headerActionsStyle,
  headerSpacerStyle,
  panelSurfaceStyle,
  tabListStyle,
  tabStyle,
} from "./dock-styles";

import type { DockView } from "../dock-view";
import type { CSSProperties } from "react";

const DockTab = ({
  view,
  selected,
}: {
  view: DockView<never>;
  selected: boolean;
}) => {
  const { actions } = useDock();
  const { beginTabDrag, draggingViewId } = useDockDrag();
  const Icon = view.icon;

  return (
    <button
      type="button"
      role="tab"
      id={`dock-tab-${view.id}`}
      aria-selected={selected}
      aria-controls={`dock-panel-${view.id}`}
      tabIndex={selected ? 0 : -1}
      data-dock-tab={view.id}
      title={view.tooltip}
      className={tabStyle({ dragging: draggingViewId === view.id })}
      onPointerDown={(event) => beginTabDrag(view.id, view.title, event)}
      onClick={() => actions.activateView(view.id)}
      onDoubleClick={() => actions.toggleFloating(view.id)}
    >
      {Icon && <Icon size={12} />}
      {view.title}
    </button>
  );
};

/**
 * One tab group: a header of draggable tabs with the shown view's actions,
 * and the shown view below it. The same component draws a docked group and
 * the group inside a floating window; `side` says which.
 */
export const DockGroupPanel = ({
  group,
  side,
  chrome,
  style,
}: {
  group: DockGroup;
  /** The dock holding the group, or null inside a floating window. */
  side: DockSide | null;
  chrome: "plain" | "card";
  style?: CSSProperties;
}) => {
  const { state, actions } = useDock();
  const presentation = usePetrinautPresentation();
  const viewIds = availableViewIds(group, state.isAvailable);
  const shownId = shownViewId(group, state.isAvailable);
  const shown = shownId === null ? undefined : state.viewById(shownId);

  if (!shown) {
    return <div className={panelSurfaceStyle({ chrome })} style={style} />;
  }

  const Content = shown.component;
  const HeaderAction =
    shown.headerActionMutates && !presentation.showMutationActions
      ? undefined
      : shown.headerAction;

  return (
    <div
      className={panelSurfaceStyle({ chrome })}
      style={style}
      data-dock-group={group.id}
      data-dock-side={side ?? "floating"}
    >
      <div
        className={groupHeaderStyle}
        data-dock-group-header=""
        data-movable={side === null ? "" : undefined}
      >
        <div
          role="tablist"
          aria-label="Views"
          tabIndex={-1}
          className={tabListStyle}
          onKeyDown={(event) => {
            const index = viewIds.indexOf(shown.id);
            const step =
              event.key === "ArrowRight"
                ? 1
                : event.key === "ArrowLeft"
                  ? -1
                  : 0;
            const next =
              viewIds[(index + step + viewIds.length) % viewIds.length];
            if (step === 0 || !next) {
              return;
            }
            event.preventDefault();
            actions.activateView(next);
            event.currentTarget
              .querySelector<HTMLElement>(`[data-dock-tab="${next}"]`)
              ?.focus();
          }}
        >
          {viewIds.map((viewId) => {
            const view = state.viewById(viewId);
            return view ? (
              <DockTab
                key={viewId}
                view={view}
                selected={viewId === shown.id}
              />
            ) : null;
          })}
        </div>
        <div className={headerSpacerStyle} />
        <div className={headerActionsStyle}>
          {HeaderAction && <HeaderAction />}
          <Button
            size="xxs"
            variant="ghost"
            iconName={side === null ? "sidebar" : "externalLink"}
            aria-label={side === null ? "Dock" : "Float"}
            tooltip={side === null ? "Dock" : "Float"}
            onClick={() => actions.toggleFloating(shown.id)}
          />
          {side !== null && (
            <Button
              size="xxs"
              variant="ghost"
              iconName="close"
              aria-label="Hide panel"
              tooltip="Hide panel"
              onClick={() => actions.setDockOpen(side, false)}
            />
          )}
        </div>
      </div>
      <div
        role="tabpanel"
        id={`dock-panel-${shown.id}`}
        aria-labelledby={`dock-tab-${shown.id}`}
        className={groupContentStyle({ bleed: shown.bleed ?? false })}
      >
        <Content key={shown.id} />
      </div>
    </div>
  );
};
