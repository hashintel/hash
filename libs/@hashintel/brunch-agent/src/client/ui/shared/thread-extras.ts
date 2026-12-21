import { useAuiState } from "@assistant-ui/react";

import type { ThreadActions, ThreadView } from "../../thread/view";

export type ThreadExtras = Pick<
  ThreadView,
  "calls" | "stopPending" | "outOfDate" | "notice"
> &
  Pick<ThreadActions, "retrySend" | "dismissNotice">;

/** Reads Brunch's extras from inside `ThreadRuntimeProvider`. */
export const useThreadExtras = <Selected>(
  selector: (extras: ThreadExtras) => Selected,
): Selected =>
  // The provider is the only writer of the thread's extras.
  useAuiState((state) => selector(state.thread.extras as ThreadExtras));
