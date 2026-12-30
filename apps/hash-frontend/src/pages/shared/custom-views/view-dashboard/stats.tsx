import { Button, Icon } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";

import { hint, surface } from "../styles";
import { ScheduleChip, ScheduleNote } from "./schedule-status";

import type { ScheduleStatus } from "../schedule";
import type { IconName } from "@hashintel/ds-components";
import type { ReactNode } from "react";

export const Stat = ({
  label,
  value,
  icon,
  detail,
  status,
  editing,
  onOpen,
}: {
  label: string;
  value: string;
  icon?: IconName;
  detail?: string;
  status?: ScheduleStatus;
  editing?: boolean;
  onOpen?: () => void;
}) => (
  <div
    className={cx(
      css({
        minWidth: "0",
        display: "flex",
        flexDirection: "column",
        gap: "2",
        overflowWrap: "anywhere",
      }),
      editing
        ? css({ py: "2", px: "1" })
        : css({ bg: "bgSolid.min", py: "5", px: "6" }),
    )}
  >
    <div
      className={css({
        display: "flex",
        gap: "2",
        alignItems: "center",
        textStyle: "sm",
        color: "fg.muted",
      })}
    >
      {icon && <Icon name={icon} size="sm" />}
      <span>
        {label}
        {status && (
          <>
            {" "}
            <ScheduleChip status={status} />
          </>
        )}
      </span>
    </div>
    <div
      className={cx(
        css({
          color: "fg.heading",
          fontWeight: "medium",
          fontVariantNumeric: "tabular-nums",
        }),
        value.length > 24
          ? css({ textStyle: "base" })
          : css({ textStyle: "2xl" }),
      )}
    >
      {onOpen ? (
        <Button size="sm" variant="link" tone="brand" onClick={onOpen}>
          {value}
        </Button>
      ) : (
        value
      )}
    </div>
    {status && <ScheduleNote status={status} />}
    {detail && <span className={hint}>{detail}</span>}
  </div>
);

export const Stats = ({ children }: { children: ReactNode }) => (
  <div className={surface}>
    <div
      className={css({
        display: "grid",
        gridTemplateColumns: "[repeat(auto-fit,minmax(min(100%,180px),1fr))]",
        gap: "[1px]",
        bg: "bd.subtle",
      })}
    >
      {children}
    </div>
  </div>
);
