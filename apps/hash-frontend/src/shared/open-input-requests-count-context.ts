import { createContext, useContext } from "react";

import type { InputRequestOfFlowRunInput } from "../graphql/api-types.gen";

/**
 * Reading the requests reads every running run the viewer can see, so they're polled less often than drafts are.
 */
export const openInputRequestsPollIntervalMultiplier = 3;

export type OpenInputRequestsCountContextValue = {
  /** How many open requests wait on the viewer, once known. */
  count?: number;
  /**
   * The requests the viewer has answered on this page, which every count and list of requests leaves out: a run's
   * entity lists an answered request as open until its workflow saves it, a moment later.
   */
  answered: InputRequestOfFlowRunInput[];
  markAnswered: (request: InputRequestOfFlowRunInput) => void;
};

export const OpenInputRequestsCountContext =
  createContext<null | OpenInputRequestsCountContextValue>(null);

/** How many flow requests wait on the viewer, for the Inbox count. */
export const useOpenInputRequestsCount = () => {
  const context = useContext(OpenInputRequestsCountContext);

  if (!context) {
    throw new Error("OpenInputRequestsCountContext missing");
  }

  return context;
};
