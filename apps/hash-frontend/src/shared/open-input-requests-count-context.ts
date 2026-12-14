import { createContext, useContext } from "react";

export type OpenInputRequestsCountContextValue = {
  /** How many open requests wait on the viewer, once known. */
  count?: number;
  refetch: () => Promise<void>;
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
