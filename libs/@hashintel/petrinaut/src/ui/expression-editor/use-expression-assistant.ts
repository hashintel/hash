import { usePluginTextEdit } from "../plugins/plugin-assistant";

import type { ExpressionAssistant } from "./assistant";

/**
 * Who writes an expression from a request in words: the running plugin that
 * writes the text of the editor's inputs. `undefined` where none does, and
 * the field then offers no request. `label` names what the expression
 * belongs to.
 */
export const useExpressionAssistant = (
  label: string,
): ExpressionAssistant | undefined => {
  const edit = usePluginTextEdit();
  return edit ? { edit, label } : undefined;
};
