import { useAuiState } from "@assistant-ui/react";

import type { ThreadActions, ThreadView } from "../../thread/view";

/** What the thread draws that assistant-ui's runtime does not expose. */
export type ThreadExtras = Pick<
  ThreadView,
  "stopPending" | "outOfDate" | "notice"
> &
  Pick<ThreadActions, "retrySend" | "reconnect">;

/** Reads Brunch's extras from inside `ThreadRuntimeProvider`. */
export const useThreadExtras = <Selected>(
  selector: (extras: ThreadExtras) => Selected,
): Selected =>
  // The provider is the only writer of the thread's extras.
  useAuiState((state) => selector(state.thread.extras as ThreadExtras));
