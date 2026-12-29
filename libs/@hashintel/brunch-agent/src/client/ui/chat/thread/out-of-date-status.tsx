import { useThreadExtras } from "../../shared/thread-extras";
import { endingNoteStyle } from "./styles";

/**
 * Says the thread shows the last record it had while the conversation
 * reconnects. assistant-ui has no connection status, so Brunch draws it.
 */
export const OutOfDateStatus = () => {
  const outOfDate = useThreadExtras((extras) => extras.outOfDate);
  return outOfDate ? (
    <div className={endingNoteStyle} role="status">
      Reconnecting. Showing the last messages received.
    </div>
  ) : null;
};
