import { defineTool } from "@flue/runtime";

import {
  brunchTools,
  type LedgerHistory,
  offerAnswersToolDescription,
  zOfferAnswersInput,
} from "@hashintel/brunch-agent";

import { closesWithCommit } from "./ledger-tools.ts";

/**
 * The turn's questions, shown on the composer with buttons for the answers
 * it offers. Returns at once; the person's answer arrives as their next
 * ordinary message.
 */
export const createOfferAnswersTool = (
  readHistory: () => Promise<LedgerHistory>,
) =>
  defineTool({
    name: brunchTools.offerAnswers,
    description: offerAnswersToolDescription,
    input: zOfferAnswersInput,
    async run({ data, toolCallId }) {
      const history = await readHistory();
      return {
        output: { offered: data.questions.length },
        // Flue ends a batch only when every call in it terminates, so the
        // closing commit's own result decides whether this turn ends. Without
        // a reply this call keeps the turn open, so the user still gets one.
        terminate: closesWithCommit(history, toolCallId),
      };
    },
  });
