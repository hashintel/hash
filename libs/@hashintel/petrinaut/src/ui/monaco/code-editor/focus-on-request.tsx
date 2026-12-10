import { useEffect } from "react";

import { useStableCallback } from "../../../react/shared/use-stable-callback";
import { useCodeNavigation } from "../code-navigation-context";

import type { editor } from "monaco-editor";

/**
 * Gives the editor of `path` focus when code navigation asks for that path.
 * A request that names a position puts the caret there and brings its line
 * into view.
 *
 * A component of its own, so that a change to the navigation's entries
 * renders this and not the editor.
 */
export const FocusOnRequest = ({
  path,
  editorInstance,
}: {
  path: string;
  editorInstance: editor.IStandaloneCodeEditor | null;
}) => {
  const { focusRequest, acknowledgeFocus } = useCodeNavigation();
  const acknowledge = useStableCallback(acknowledgeFocus);
  const request = focusRequest?.path === path ? focusRequest : null;

  useEffect(() => {
    if (!editorInstance || !request) return;
    const frame = requestAnimationFrame(() => {
      // A disposed editor has no model. The one that replaces it answers.
      if (!editorInstance.getModel()) return;
      if (request.position) {
        const position = {
          lineNumber: request.position.line + 1,
          column: request.position.character + 1,
        };
        // Monaco learns the size of its container from a resize observer,
        // which reports after this frame. An editor that has just mounted
        // would centre the line in the few pixels it started with.
        editorInstance.layout();
        editorInstance.setPosition(position);
        editorInstance.revealPositionInCenterIfOutsideViewport(position);
      }
      editorInstance.focus();
      acknowledge(request.path);
    });
    return () => cancelAnimationFrame(frame);
  }, [editorInstance, request, acknowledge]);

  return null;
};
