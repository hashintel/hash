import { useRef } from "react";

import {
  PortalContainerContext,
  Toast,
  Toaster,
} from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { getDeletedToastId } from "./deleted-steps";

import type { DeletedSteps } from "./deleted-steps";

/*
 * The toasts stack over the canvas, centred in the part no panel covers, just above its toolbar. The DS Toaster places
 * them on the viewport, so it portals into this box: `contain` makes it what their fixed positions are relative to.
 */
const toastArea = css({
  position: "absolute",
  top: "0",
  left: "0",
  /* Clears the canvas toolbar (15px from the bottom, 38px tall) by the 28px gap in the design, less the DS's 16px. */
  bottom: "[68px]",
  contain: "layout",
  pointerEvents: "none",
  zIndex: "docked",
});

export const DeletedStepsToast = ({
  deleted,
  coveredRight,
  onUndo,
  onExit,
}: {
  deleted: DeletedSteps | null;
  /** How much of the canvas's right edge a panel covers, in pixels. */
  coveredRight: number;
  onUndo: () => void;
  /** Called with the delete's key once its toast has gone. */
  onExit: (key: number) => void;
}) => {
  const areaRef = useRef<HTMLDivElement>(null);

  return (
    <div ref={areaRef} className={toastArea} style={{ right: coveredRight }}>
      <PortalContainerContext.Provider value={areaRef}>
        <Toaster>
          {deleted && (
            <Toast
              key={deleted.key}
              id={getDeletedToastId(deleted.key)}
              position="bottom"
              onStatusChange={({ status }) => {
                if (status === "exit") {
                  onExit(deleted.key);
                }
              }}
            >
              <Toast.Title title={deleted.message} />
              <Toast.Actions
                actions={
                  <Toast.Action closeToast onClick={onUndo}>
                    Undo
                  </Toast.Action>
                }
              />
            </Toast>
          )}
        </Toaster>
      </PortalContainerContext.Provider>
    </div>
  );
};
