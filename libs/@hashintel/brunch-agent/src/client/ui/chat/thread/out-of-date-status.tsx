import { Button } from "@hashintel/ds-components";

import { useThreadExtras } from "../../shared/thread-extras";
import { endingNoteStyle } from "./styles";

/**
 * Says the thread is not current while the conversation reconnects, or after
 * following it failed, when it offers to follow it again. assistant-ui has no
 * connection status, so Brunch draws it.
 */
export const OutOfDateStatus = () => {
  const outOfDate = useThreadExtras((extras) => extras.outOfDate);
  const reconnect = useThreadExtras((extras) => extras.reconnect);
  return outOfDate === false ? null : (
    <div className={endingNoteStyle} role="status">
      {outOfDate === "reconnecting" ? (
        "Reconnecting. Recent messages may be missing."
      ) : (
        <>
          Brunch can no longer follow this conversation. Recent messages may be
          missing.{" "}
          <Button size="xs" variant="ghost" onClick={reconnect}>
            Reconnect
          </Button>
        </>
      )}
    </div>
  );
};
