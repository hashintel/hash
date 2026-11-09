import { use, useEffect, useRef } from "react";

import { UserSettingsContext } from "./user-settings-context";

import type { CursorMode, TimelineChartType } from "./editor-context";

/**
 * Debounced sync of the EditorState values the user expects back next time
 * → UserSettingsContext.
 *
 * Skips the initial call on mount so we don't overwrite persisted settings
 * with defaults before the editor has had a chance to initialize from them.
 */
export const useSyncEditorToSettings = (values: {
  cursorMode: CursorMode;
  timelineChartType: TimelineChartType;
}) => {
  const { setCursorMode, setTimelineChartType } = use(UserSettingsContext);

  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined);
  const mountedRef = useRef(false);

  useEffect(() => {
    if (!mountedRef.current) {
      mountedRef.current = true;
      return;
    }

    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      setCursorMode(values.cursorMode);
      setTimelineChartType(values.timelineChartType);
    }, 100);

    return () => clearTimeout(timerRef.current);
  }, [
    values.cursorMode,
    values.timelineChartType,
    setCursorMode,
    setTimelineChartType,
  ]);
};
