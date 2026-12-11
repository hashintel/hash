import { Icon, LoadingSpinner } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

export const workFoldStyle = css({
  display: "flex",
  flexDirection: "column",
  minWidth: "[0]",
});
export const workTriggerStyle = css({
  display: "inline-flex",
  alignSelf: "flex-start",
  alignItems: "center",
  gap: "1",
  padding: "[2px 6px 2px 2px]",
  border: "none",
  borderRadius: "md",
  backgroundColor: "[transparent]",
  _hover: { backgroundColor: "neutral.a20" },
  _focusVisible: { outline: "[2px solid {colors.blue.s90}]" },
  fontSize: "[13px]",
  fontWeight: "medium",
  color: "neutral.s100",
  textAlign: "left",
  cursor: "pointer",
  "& [data-chevron]": {
    transition: "[transform 150ms ease]",
  },
  "&[data-state=closed] [data-chevron]": { transform: "[rotate(90deg)]" },
  "&[data-state=open] [data-chevron]": { transform: "[rotate(180deg)]" },
  "&[data-working=true] [data-label]": {
    backgroundImage:
      "[linear-gradient(110deg, {colors.neutral.s100} 35%, {colors.neutral.s60} 50%, {colors.neutral.s100} 65%)]",
    backgroundSize: "[200% 100%]",
    backgroundClip: "text",
    color: "[transparent]",
    animation: "[shimmer 2.4s linear infinite]",
    "@media (prefers-reduced-motion: reduce)": { animation: "none" },
  },
  "&[data-pending]": {
    cursor: "default",
    _hover: { backgroundColor: "[transparent]" },
  },
});
const workIconSlotStyle = css({
  display: "inline-flex",
  alignItems: "center",
  justifyContent: "center",
  width: "[16px]",
  height: "[16px]",
  flexShrink: 0,
});
const spinnerStyle = css({
  color: "blue.s90",
  "@media (prefers-reduced-motion: reduce)": {
    animation: "[none !important]",
  },
});

export const WorkIcon = ({ working }: { working: boolean }) => (
  <span className={workIconSlotStyle}>
    {working ? (
      <LoadingSpinner aria-hidden="true" size="xs" className={spinnerStyle} />
    ) : (
      <Icon name="sparkles" size="sm" />
    )}
  </span>
);

/**
 * Stands where a reply's work will appear until its first part arrives, or
 * (`tail`) under a finished answer while the turn still runs.
 */
export const ThreadWorkingRow = ({
  label,
  tail = false,
}: {
  label: string;
  tail?: boolean;
}) => (
  <div
    className={workFoldStyle}
    data-work-status={tail ? undefined : "pending"}
    data-answer-tail={tail || undefined}
  >
    <span className={workTriggerStyle} data-working data-pending role="status">
      <WorkIcon working />
      <span data-label>{label}</span>
    </span>
  </div>
);
