import type { PluginTextEdit } from "../plugins/define-petrinaut-plugin";

/** What the editor calls a request for the assistant, where it offers one. */
export const writeWithAssistantLabel = "Write with the assistant";

/**
 * What a code editor needs to take a request for the assistant: who writes,
 * and what the code is. An editor that is given none has no request line.
 */
export type CodeAssistant = {
  /** The `edit` of the plugin that writes the text of the editor's inputs. */
  edit: PluginTextEdit["edit"];
  /** What the code is, as the request names it: `Firing rate of "Infect"`. */
  label: string;
  /**
   * Gives what the assistant is told of the code: what it is given, and what
   * it returns. Called when a request is sent, and at no other time.
   */
  guidance: () => string;
};
