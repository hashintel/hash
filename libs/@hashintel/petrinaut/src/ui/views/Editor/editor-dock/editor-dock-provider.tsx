import { use, type ReactNode } from "react";

import {
  DEFAULT_BOTTOM_PANEL_HEIGHT,
  DEFAULT_LEFT_SIDEBAR_WIDTH,
  DEFAULT_PROPERTIES_PANEL_WIDTH,
} from "../../../../react/state/panel-defaults";
import {
  UserSettingsContext,
  type PanelStyle,
} from "../../../../react/state/user-settings-context";
import {
  MAX_BOTTOM_PANEL_HEIGHT,
  MAX_LEFT_SIDEBAR_WIDTH,
  MAX_PROPERTIES_PANEL_WIDTH,
  MIN_BOTTOM_PANEL_HEIGHT,
  MIN_LEFT_SIDEBAR_WIDTH,
  MIN_PROPERTIES_PANEL_WIDTH,
} from "../../../constants/ui";
import { DockProvider } from "../../../dock/dock-provider";
import { createDefaultLayout } from "../../../dock/dock-view";
import { parseDockLayout } from "../../../dock/parse-dock-layout";
import { useEditorDockContext } from "./editor-dock-context";
import { editorDockViews, useEditorDockViews } from "./editor-dock-views";

import type { DockChrome, DockSizeLimits } from "../../../dock/dock-context";

const chromeByStyle: Record<PanelStyle, DockChrome> = {
  flush: { gap: 0, radius: 0 },
  snug: { gap: 6, radius: 10 },
  roomy: { gap: 10, radius: 14 },
};

const sizeLimits: DockSizeLimits = {
  left: { min: MIN_LEFT_SIDEBAR_WIDTH, max: MAX_LEFT_SIDEBAR_WIDTH },
  right: { min: MIN_PROPERTIES_PANEL_WIDTH, max: MAX_PROPERTIES_PANEL_WIDTH },
  bottom: { min: MIN_BOTTOM_PANEL_HEIGHT, max: MAX_BOTTOM_PANEL_HEIGHT },
};

/**
 * The editor's dock: its views, their availability read off the editor, and
 * a layout kept in the user settings, so panels stay where the user put them.
 */
export const EditorDockProvider = ({ children }: { children: ReactNode }) => {
  const { dockLayout, setDockLayout, panelStyle } = use(UserSettingsContext);
  const context = useEditorDockContext();
  const views = useEditorDockViews();

  return (
    <DockProvider
      views={views}
      context={context}
      initialLayout={() =>
        parseDockLayout(dockLayout) ??
        createDefaultLayout(editorDockViews, {
          left: { size: DEFAULT_LEFT_SIDEBAR_WIDTH, open: true },
          right: { size: DEFAULT_PROPERTIES_PANEL_WIDTH, open: true },
          bottom: { size: DEFAULT_BOTTOM_PANEL_HEIGHT, open: false },
        })
      }
      chrome={chromeByStyle[panelStyle]}
      sizeLimits={sizeLimits}
      onLayoutChange={setDockLayout}
    >
      {children}
    </DockProvider>
  );
};
