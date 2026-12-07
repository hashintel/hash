import { Collapsible } from "@ark-ui/react/collapsible";
import { type ReactNode, useState } from "react";

import { Icon } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { WorkIcon, workFoldStyle, workTriggerStyle } from "../../../thread";
import { collapsibleContentStyle } from "../shared/collapsible-content-style";
import { useElapsedTime } from "../shared/use-elapsed-time";

export type BrunchWorkStatus = "streaming" | "settled" | "approval" | "stopped";

export const BrunchWorkFold = ({
  status,
  elapsedMs,
  preserveOpen = false,
  children,
}: {
  status: BrunchWorkStatus;
  elapsedMs?: number;
  preserveOpen?: boolean;
  children: ReactNode;
}) => {
  const observedElapsed = useElapsedTime(status === "streaming");
  const duration = observedElapsed ?? elapsedMs;
  const defaultOpen = status !== "settled";
  const [disclosure, setDisclosure] = useState({ status, open: defaultOpen });
  // Brunch keeps the reader's disclosure state across tool/text phases.
  // A new approval is the exception: it must reveal the decision controls.
  if (disclosure.status !== status)
    setDisclosure({
      status,
      open:
        preserveOpen && status !== "approval" ? disclosure.open : defaultOpen,
    });
  const label =
    status === "streaming"
      ? "Working…"
      : status === "approval"
        ? "Approval required"
        : status === "stopped"
          ? "Stopped"
          : duration === undefined
            ? "Activity"
            : `Activity · ${Math.floor(duration / 1_000)}s`;
  return (
    <Collapsible.Root
      className={workFoldStyle}
      open={disclosure.open}
      onOpenChange={({ open }) => setDisclosure({ status, open })}
      data-work-status={status}
    >
      <Collapsible.Trigger
        className={workTriggerStyle}
        data-working={status === "streaming"}
      >
        <WorkIcon working={status === "streaming"} />
        <span data-label>{label}</span>
        <Icon name="chevronUp" size="xs" data-chevron />
      </Collapsible.Trigger>
      <Collapsible.Content className={collapsibleContentStyle}>
        <div
          data-work-details
          className={css({
            display: "flex",
            flexDirection: "column",
            gap: "2",
            margin: "[4px 0 2px 5px]",
            paddingLeft: "3",
            borderLeft: "[2px solid {colors.neutral.a30}]",
          })}
        >
          {children}
        </div>
      </Collapsible.Content>
    </Collapsible.Root>
  );
};
