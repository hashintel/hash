import { Button } from "@hashintel/ds-components";

import { useThreadExtras } from "../../shared/thread-extras";
import { endingNoteStyle } from "./styles";

const statusText = {
  reconnecting: "Reconnecting. Showing the last messages received.",
  failed:
    "Brunch can no longer follow this conversation. Showing the last messages received.",
  connecting: "Connecting to this conversation.",
  unreceived:
    "Your message was sent, but Brunch could not load this conversation.",
};

/**
 * Says the thread is not current while the conversation connects, or after
 * following it failed, when it offers to follow it again. assistant-ui has no
 * connection status, so Brunch draws it.
 */
export const OutOfDateStatus = () => {
  const outOfDate = useThreadExtras((extras) => extras.outOfDate);
  const reconnect = useThreadExtras((extras) => extras.reconnect);
  return outOfDate === false ? null : (
    <div className={endingNoteStyle} role="status">
      {statusText[outOfDate]}
      {(outOfDate === "failed" || outOfDate === "unreceived") && (
        <>
          {" "}
          <Button size="xs" variant="ghost" onClick={reconnect}>
            Reconnect
          </Button>
        </>
      )}
    </div>
  );
};
