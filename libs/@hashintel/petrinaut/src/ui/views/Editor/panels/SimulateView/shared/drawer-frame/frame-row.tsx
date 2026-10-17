/**
 * Cards side by side under the bands and above the columns: a study's
 * objective by trial beside its parameters. One column per card at every
 * width, each taking an equal share, all one height.
 */
import { css } from "@hashintel/ds-helpers/css";

import type { ReactNode } from "react";

const rowStyle = css({
  display: "grid",
  gap: "4",
  alignItems: "stretch",
  gridAutoFlow: "column",
  gridAutoColumns: "[minmax(0, 1fr)]",
  flexShrink: "0",
});

export const FrameRow = ({ children }: { children: ReactNode }) => (
  <div className={rowStyle} data-frame-row>
    {children}
  </div>
);
