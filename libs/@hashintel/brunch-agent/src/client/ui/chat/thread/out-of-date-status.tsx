import { useThreadExtras } from "../../shared/thread-extras";
import { endingNoteStyle } from "./styles";

/**
 * Says the thread shows the last record it had while the conversation
 * reconnects, or after following it failed. assistant-ui has no connection
 * status, so Brunch draws it.
 */
export const OutOfDateStatus = () => {
  const outOfDate = useThreadExtras((extras) => extras.outOfDate);
  return outOfDate === false ? null : (
    <div className={endingNoteStyle} role="status">
      {outOfDate === "reconnecting"
        ? "Reconnecting. Showing the last messages received."
        : "Brunch can no longer follow this conversation. Showing the last messages received."}
    </div>
  );
};
