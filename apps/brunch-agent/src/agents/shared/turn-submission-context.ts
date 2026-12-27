import {
  type DeliveredMessage,
  useAgentStart,
  usePersistentState,
} from "@flue/runtime";

import {
  type PetrinautSubmissionContext,
  petrinautSubmissionContext,
} from "@hashintel/brunch-agent";

const keptSubmissionStateName = "brunch.turn-submission.v1";

/**
 * The host context (interview allowance, selection, words) the render reads
 * for the current delivery.
 *
 * Flue renders from the current delivery, and a signal the host appends
 * during a turn becomes that delivery. So each submission keeps its context
 * in persistent state when the agent starts (the parsed context for a message
 * from the person that carries any, none otherwise), and while the current delivery is one
 * of `continuingSignalTypes`, which continue the person's turn, the render
 * reads the kept context. Every request of the turn then has the same
 * instructions. Any other signal, such as a turn of Ledger comments, reads
 * none: it sits outside the interview.
 *
 * @param incoming The current delivery's parsed host context, or `undefined`
 *   for a signal delivery.
 */
export const useTurnSubmissionContext = ({
  delivery,
  incoming,
  continuingSignalTypes,
}: {
  readonly delivery: DeliveredMessage;
  readonly incoming: PetrinautSubmissionContext | undefined;
  readonly continuingSignalTypes: ReadonlySet<string>;
}): PetrinautSubmissionContext | undefined => {
  const [kept, setKept] = usePersistentState<PetrinautSubmissionContext | null>(
    keptSubmissionStateName,
    null,
  );
  useAgentStart(() => {
    const next =
      incoming === undefined ||
      petrinautSubmissionContext(incoming) === undefined
        ? null
        : incoming;
    if (JSON.stringify(next) !== JSON.stringify(kept)) setKept(next);
  });
  if (delivery.kind === "user") return incoming;
  return continuingSignalTypes.has(delivery.type)
    ? (kept ?? undefined)
    : undefined;
};
