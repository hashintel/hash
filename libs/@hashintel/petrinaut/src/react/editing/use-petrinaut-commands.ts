import { use } from "react";

import { ActiveNetContext } from "../document/active-net-context";
import { useCoreInstance } from "../document/use-petrinaut-instance";
import { useHostRulesFeedback } from "./use-host-rules-feedback";
import { useIsReadOnly } from "./use-is-read-only";
import { useReadOnlyFeedback } from "./use-read-only-feedback";

import type {
  GroupExtraction,
  PetrinautCommands,
} from "@hashintel/petrinaut-core";

/**
 * The commands as the editor calls them. One that the editor does not run,
 * read-only or refused by the host's rules, answers with nothing done.
 */
type GuardedPetrinautCommands = Omit<
  PetrinautCommands,
  "convertGroupToComponent"
> & {
  convertGroupToComponent: (
    input: Parameters<PetrinautCommands["convertGroupToComponent"]>[0],
  ) => GroupExtraction | null;
};

/**
 * React-facing bundle of composite host commands (clipboard paste,
 * auto-layout, ...).
 *
 * Each command shows the read-only notice and returns a default-shaped result
 * when {@link useIsReadOnly} returns `true`, matching the behaviour of
 * {@link usePetrinautMutations}. A paste into an editor that only composes
 * says why it does nothing, where Core itself would throw. Components MUST
 * NOT reach for `usePetrinautInstance().commands` directly.
 */
export function usePetrinautCommands(): GuardedPetrinautCommands {
  const instance = useCoreInstance("usePetrinautCommands");
  const isReadOnly = useIsReadOnly();
  const notifyReadOnly = useReadOnlyFeedback();
  const { activeComponentId } = use(ActiveNetContext);
  const notifyHostRules = useHostRulesFeedback();
  const { commands } = instance;

  /** Says why the host's rules refuse a command, where Core itself would throw. */
  const refused = (name: keyof PetrinautCommands, input: unknown): boolean => {
    const refusal = instance.commandRefusal(name, input);
    if (refusal !== null) {
      notifyHostRules(refusal);
    }
    return refusal !== null;
  };

  return {
    applyClipboardPaste(input) {
      if (isReadOnly) {
        notifyReadOnly();
        return { newItemIds: [] };
      }
      const targeted = { ...input, targetComponentId: activeComponentId };
      return refused("applyClipboardPaste", targeted)
        ? { newItemIds: [] }
        : commands.applyClipboardPaste(targeted);
    },
    convertGroupToComponent(input) {
      if (isReadOnly) {
        notifyReadOnly();
        return null;
      }
      const targeted = { ...input, targetComponentId: activeComponentId };
      return refused("convertGroupToComponent", targeted)
        ? null
        : commands.convertGroupToComponent(targeted);
    },
    async applyAutoLayout() {
      if (isReadOnly) {
        notifyReadOnly();
        return { commitCount: 0 };
      }
      const targeted = { targetComponentId: activeComponentId };
      return refused("applyAutoLayout", targeted)
        ? { commitCount: 0 }
        : commands.applyAutoLayout(targeted);
    },
  };
}
