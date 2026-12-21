import { createContext, type RefObject } from "react";

/**
 * The trigger of the fold a call draws in, which a card the person answered
 * hands focus back to as it goes, with `preventScroll` so the transcript stays
 * where the person reads.
 */
export const FoldTriggerContext = createContext<
  RefObject<HTMLButtonElement | null> | undefined
>(undefined);
