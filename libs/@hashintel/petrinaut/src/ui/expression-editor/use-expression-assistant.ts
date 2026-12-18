import { usePluginAssistantEdit } from "../plugins/plugin-assistant";
import { expressionAssistantOf, type ExpressionAssistant } from "./assistant";

/**
 * Who writes an expression from a request in words: the plugin assistant
 * the editor shows, where it edits text. `undefined` where none does, and
 * the field then offers no request. `label` names what the expression
 * belongs to.
 */
export const useExpressionAssistant = (
  label: string,
): ExpressionAssistant | undefined => {
  const edit = usePluginAssistantEdit();
  return edit ? expressionAssistantOf(edit, label) : undefined;
};
