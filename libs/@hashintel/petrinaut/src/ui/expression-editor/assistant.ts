/**
 * Who writes an expression from a request in words, as the field is given
 * it: the text edit of a plugin, with the name of what the expression
 * belongs to.
 */
import type { PluginTextEdit } from "../plugins/define-petrinaut-plugin";

export type ExpressionAssistant = {
  /** The `edit` of the plugin that writes the text of the editor's inputs. */
  edit: PluginTextEdit["edit"];
  /** What the expression belongs to, as the request names it: `Metric "Load"`. */
  label: string;
};

/** The language of an expression, as a request names it. */
export const expressionLanguageId = "petrinaut-expression";
