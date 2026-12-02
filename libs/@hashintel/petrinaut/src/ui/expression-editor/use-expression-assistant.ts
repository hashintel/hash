import { useUserSettings } from "../../react/state/user-settings-context";
import {
  anthropicAssistant,
  type ExpressionAssistant,
} from "./expression-editor/assistant";

/** Who writes an expression from a request in words: Claude, with the key of the settings. */
export const useExpressionAssistant = (): ExpressionAssistant => {
  const anthropicApiKey = useUserSettings(
    (settings) => settings.anthropicApiKey,
  );
  return anthropicAssistant(
    anthropicApiKey,
    "Add an Anthropic API key in Settings, under Labs, to have Claude write the expression.",
  );
};
