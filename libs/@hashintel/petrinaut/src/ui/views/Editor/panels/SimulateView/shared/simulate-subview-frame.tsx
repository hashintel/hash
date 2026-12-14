import { css, cx } from "@hashintel/ds-helpers/css";

import { simulationHeaderStyle } from "./simulation-header";

import type { ReactNode } from "react";

const mainContainerStyle = css({
  display: "flex",
  flexDirection: "column",
  flex: "1",
  minWidth: "[0]",
  height: "full",
  backgroundColor: "white",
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
  borderBottomColor: "neutral.s30",
});

const headerTitleStyle = css({
  textStyle: "base",
  fontWeight: "medium",
  color: "neutral.s90",
});

const contentStyle = css({
  flex: "1",
  display: "flex",
  flexDirection: "column",
  minHeight: "[0]",
  overflowY: "auto",
  backgroundColor: "white",
});

type SimulateSubviewFrameProps = {
  action: ReactNode;
  children: ReactNode;
  title: string;
};

export const SimulateSubviewFrame = ({
  action,
  children,
  title,
}: SimulateSubviewFrameProps) => (
  <div className={mainContainerStyle}>
    <div className={cx(simulationHeaderStyle(), headerStyle)}>
      <span className={headerTitleStyle}>{title}</span>
      {action}
    </div>

    <div className={contentStyle}>{children}</div>
  </div>
);
