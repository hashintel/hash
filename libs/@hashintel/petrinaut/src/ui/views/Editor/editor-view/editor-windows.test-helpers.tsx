import { type ReactNode, use, useState } from "react";

import {
  EditorContext,
  type EditorContextValue,
} from "../../../../react/state/editor-context";
import {
  closeWindow,
  type OpenWindow,
  openWindow,
  raiseWindow,
  replaceWindow,
  windowOf,
} from "../../../../react/state/open-windows";
import {
  chooseCard,
  chooseSurface,
  takeBackView,
} from "../../../../react/state/results-choices";

/**
 * The editor's state for the windows and the choices in an experiment's
 * results, with the real transitions, for a test that changes either.
 * `overrides` replaces any other part of the editor, such as an action the
 * test watches.
 */
export const WindowsEditor = ({
  initial = [],
  overrides,
  children,
}: {
  initial?: readonly OpenWindow[];
  overrides?: Partial<EditorContextValue>;
  children: ReactNode;
}) => {
  const editor = use(EditorContext);
  const [openWindows, setOpenWindows] = useState(initial);
  const [resultsChoices, setResultsChoices] = useState(editor.resultsChoices);

  return (
    <EditorContext
      value={{
        ...editor,
        ...overrides,
        openWindows,
        openWindow: (window) =>
          setOpenWindows((windows) => openWindow(windows, window)),
        closeWindow: (key) => {
          setOpenWindows((windows) => closeWindow(windows, key));
          setResultsChoices((choices) =>
            takeBackView(choices, windowOf(openWindows, key)),
          );
        },
        bringWindowToFront: (key) =>
          setOpenWindows((windows) => raiseWindow(windows, key)),
        resultsChoices,
        chooseCard: (experimentId, metricId, change) =>
          setResultsChoices((choices) =>
            chooseCard(choices, experimentId, metricId, change),
          ),
        chooseSurface: (experimentId, change) =>
          setResultsChoices((choices) =>
            chooseSurface(choices, experimentId, change),
          ),
        updateWindow: (window) =>
          setOpenWindows((windows) => replaceWindow(windows, window)),
      }}
    >
      {children}
    </EditorContext>
  );
};
