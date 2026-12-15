import { useRef } from "react";

import {
  PortalContainerContext,
  Toast,
  Toaster,
} from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import type { DeletedSteps } from "./deleted-steps";

/*
 * The toast sits over the canvas, centred in the part no panel covers, just above its toolbar. The DS Toaster places
 * toasts on the viewport, so it portals into this box: `contain` makes it what their fixed positions are relative to.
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
/*
 * As wide as its text, as in the design, up to the DS's width or the uncovered canvas's if that's narrower: beside an
 * open panel, its Undo would be under one. The DS can't size a toast to its text yet, so this caps it with a more
 * specific selector: a plain class's `maxWidth` loses to the recipe's, which comes later in the stylesheet.
 */
const toast = css({
  "--toast-width": "[fit-content]",
  "[data-scope=toast]&": {
    maxWidth: "[min(var(--toast-width-default), 100%)]",
  },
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
              className={toast}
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
