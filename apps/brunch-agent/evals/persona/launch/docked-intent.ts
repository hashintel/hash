/** The launcher's step between a persona's words and the browser: read what is docked, then resolve once. */
import { dockedQuestionsOf } from "../browser-turn.ts";
import {
  resolvePersonaIntent,
  type ResolvedSubmission,
} from "../shared/docked-answers.ts";

import type { PersonaUtterance } from "../browser-bridge.ts";
import type { FlueConversationSnapshot } from "@flue/sdk";

/**
 * Resolve an utterance against the questions docked now, read from the
 * conversation's history. Before the conversation exists nothing is docked.
 * A pick that names no option is reported through `warn`, not dropped.
 */
export const resolveAgainstConversation = async (
  utterance: PersonaUtterance,
  {
    history,
    warn,
  }: {
    /** Undefined until Brunch has admitted the first message. */
    readonly history: (() => Promise<FlueConversationSnapshot>) | undefined;
    readonly warn: (message: string) => void;
  },
): Promise<ResolvedSubmission> => {
  if (utterance.kind === "opening")
    return { submission: utterance.text, unanswered: [], unmatchedPicks: [] };
  const resolved = resolvePersonaIntent(
    history === undefined ? [] : dockedQuestionsOf(await history()),
    utterance,
  );
  if (resolved.unmatchedPicks.length > 0)
    warn(
      `Warning: ${resolved.unmatchedPicks.map((label) => `pick "${label}"`).join(", ")} matched no option of the docked questions.`,
    );
  return resolved;
};
