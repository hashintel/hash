import { useAui } from "@assistant-ui/react";
import { useLexicalComposerContext } from "@lexical/react/LexicalComposerContext";
import { COMMAND_PRIORITY_LOW, KEY_ENTER_COMMAND } from "lexical";
import { useEffect } from "react";

/**
 * A plugin of the rich input, with the input's `submitMode="none"`: Enter
 * submits the enclosing form, as `ComposerPrimitive.Input` does, so the
 * form's own submit handling decides what Enter does (send, or a host's
 * takeover). The input's own Enter handler runs first, at a higher priority,
 * and gives an open trigger popover the key to pick its item; this one runs
 * before plain text's, which would add a line.
 *
 * While a reply runs, Enter does nothing: it neither submits nor adds a line.
 * Shift+Enter (a line) and Enter that confirms an IME composition keep their
 * own behaviour.
 */
export const FormEnterPlugin = () => {
  const [editor] = useLexicalComposerContext();
  const aui = useAui();
  useEffect(
    () =>
      editor.registerCommand(
        KEY_ENTER_COMMAND,
        (event) => {
          if (
            event === null ||
            event.shiftKey ||
            event.isComposing ||
            event.keyCode === 229
          ) {
            return false;
          }
          event.preventDefault();
          if (!aui.thread().getState().isRunning) {
            editor.getRootElement()?.closest("form")?.requestSubmit();
          }
          return true;
        },
        COMMAND_PRIORITY_LOW,
      ),
    [editor, aui],
  );
  return null;
};
