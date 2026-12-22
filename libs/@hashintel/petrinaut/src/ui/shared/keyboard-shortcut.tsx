import { Kbd, Tooltip } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import type { ReactNode } from "react";

export const KeyboardShortcut = ({
  shortcut,
  tone = "default",
}: {
  shortcut: string;
  tone?: "default" | "inverse";
}) => <Kbd keys={shortcut} variant={tone === "inverse" ? "soft" : "outline"} />;

const tooltipLabelStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  marginInlineEnd: "-1",
});

export const ShortcutTooltip = ({
  label,
  shortcut,
  children,
}: {
  label: string;
  shortcut?: string;
  children: ReactNode;
}) => (
  <Tooltip
    content={
      shortcut ? (
        <span className={tooltipLabelStyle}>
          {label} <Kbd keys={shortcut} variant="soft" />
        </span>
      ) : (
        label
      )
    }
  >
    {children}
  </Tooltip>
);
