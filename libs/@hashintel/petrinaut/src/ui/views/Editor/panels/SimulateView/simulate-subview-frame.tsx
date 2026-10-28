import { css, cx } from "@hashintel/ds-helpers/css";

import { Stack } from "../../../../components/stack";
import { simulationHeaderStyle } from "./shared/simulation-header";

import type { ReactNode } from "react";

const mainContainerStyle = css({
  display: "flex",
  flexDirection: "column",
  flex: "1",
  minWidth: "[0]",
  height: "full",
  backgroundColor: "neutral.s00",
});

const headerStyle = css({
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  paddingLeft: "[18px]",
  paddingRight: "[20px]",
  paddingY: "[12px]",
  borderBottomWidth: "[1px]",
  borderBottomStyle: "solid",
  borderBottomColor: "neutral.s40",
});

const headerTitleStyle = css({
  fontSize: "sm",
  fontWeight: "medium",
  color: "neutral.s120",
  // Lets a long title truncate instead of pushing the actions off the frame.
  minWidth: "[0]",
  marginRight: "2",
});

const contentStyle = css({
  flex: "1",
  display: "flex",
  flexDirection: "column",
  minHeight: "[0]",
  overflowY: "auto",
  backgroundColor: "neutral.s00",
});

type SimulateSubviewFrameProps = {
  action: ReactNode;
  children: ReactNode;
  /** A string, or a node for a header with controls (e.g. a back button). */
  title: ReactNode;
};

export const SimulateSubviewFrame = ({
  action,
  children,
  title,
}: SimulateSubviewFrameProps) => (
  <Stack className={mainContainerStyle}>
    <div className={cx(simulationHeaderStyle(), headerStyle)}>
      <span className={headerTitleStyle}>{title}</span>
      {action}
    </div>

    <div className={contentStyle}>{children}</div>
  </Stack>
);
