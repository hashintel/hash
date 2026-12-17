/**
 * Who writes an expression from a request in words, as the field is given
 * it: the `edit` of the plugin assistant the editor shows, asked for one
 * expression at a time.
 */
import type { PluginAssistant } from "../plugins/define-petrinaut-plugin";
import type { ExpressionModelCall } from "@hashintel/petrinaut-core";

/** What the field asks to write an expression. */
export type ExpressionAssistant = ExpressionModelCall<AbortSignal>;

/**
 * The plugin assistant's `edit` as the field calls it. `label` names what
 * the expression belongs to, as the assistant is told of it.
 */
export const expressionAssistantOf =
  (
    edit: NonNullable<PluginAssistant["edit"]>,
    label: string,
  ): ExpressionAssistant =>
  async ({ instructions, request, current, previous, signal }) => {
    const reply = await edit({
      instruction: request,
      text: current.expression,
      // The field asks for the whole expression: its check judges nothing less.
      selection: null,
      target: { language: "petrinaut-expression", label },
      guidance: instructions,
      problems: current.problems,
      previous: previous.map(({ expression, problems }) => ({
        text: expression,
        problems,
      })),
      signal: signal ?? new AbortController().signal,
    });
    return reply.kind === "edit"
      ? { expression: reply.text, note: reply.note }
      : { expression: null, note: reply.note };
  };
