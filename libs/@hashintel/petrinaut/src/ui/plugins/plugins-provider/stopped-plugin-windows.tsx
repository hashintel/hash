import { useEffect } from "react";

import {
  useEditorActions,
  useEditorState,
} from "../../../react/state/editor-context";
import { windowKey } from "../../../react/state/open-windows";
import { usePluginStatuses } from "../running-plugins";

/**
 * Closes the windows of a plugin that stopped: the user switched it off, its
 * hook threw, or the host no longer passes it. It goes by the plugin's
 * status and not by its host, which a `readonly` toggle mounts again: the
 * plugin's windows stay through that.
 */
export const StoppedPluginWindows = () => {
  const { closeWindow } = useEditorActions();
  const openWindows = useEditorState((editor) => editor.openWindows);
  const runningIds = usePluginStatuses().flatMap(({ plugin, status }) =>
    status === "on" ? [plugin.manifest.id] : [],
  );
  const stopped = openWindows.filter(
    ({ openedBy }) => openedBy !== undefined && !runningIds.includes(openedBy),
  );

  useEffect(() => {
    for (const window of stopped) {
      closeWindow(windowKey(window));
    }
  }, [stopped, closeWindow]);

  return null;
};
