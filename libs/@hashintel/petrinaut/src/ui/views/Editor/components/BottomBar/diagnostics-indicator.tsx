import { use, useState } from "react";

import { css, cva } from "@hashintel/ds-helpers/css";
import { DiagnosticsIcon, useHashIconMotionAllowed } from "@hashintel/ds-icons";

import { LanguageClientContext } from "../../../../../react/lsp/context";
import { useCompositionProblems } from "../../shared/use-composition-problems";
import { useEntityIdProblems } from "../../shared/use-entity-id-problems";
import { ToolbarButton } from "./toolbar-button";

const iconContainerStyle = cva({
  base: {
    display: "flex",
    alignItems: "center",
    gap: "[2px]",
    borderRadius: "md",
    padding: "[1px 5px]",
    height: "[22px]",
  },
  variants: {
    status: {
      error: {
        backgroundColor: "[rgba(239, 68, 68, 0.1)]",
        color: "[#dc2626]",
      },
      warning: {
        backgroundColor: "[rgba(245, 158, 11, 0.1)]",
        color: "[#d97706]",
      },
      valid: {
        backgroundColor: "[rgba(34, 197, 94, 0.1)]",
        color: "[#16a34a]",
      },
    },
  },
});

const animatedContainerStyle = css({
  display: "flex",
  alignItems: "center",
  fontSize: "sm",
  lineHeight: "[20px]",
  fontVariantNumeric: "tabular-nums",
  "& > svg": { flexShrink: "0", position: "relative", zIndex: "[1]" },
});

const countWindowStyle = css({
  flexShrink: "0",
  overflow: "hidden",
  maskImage: "[linear-gradient(to right, transparent, black 4px)]",
});

const animatedCountStyle = css({
  display: "block",
  paddingLeft: "[4px]",
  fontWeight: "medium",
  whiteSpace: "nowrap",
});

const AnimatedDiagnosticsContents = ({
  count,
  status,
  motionAllowed,
}: {
  count: number;
  status: "valid" | "warning" | "error";
  motionAllowed: boolean;
}) => {
  const [displayedCount, setDisplayedCount] = useState(count);
  if (count > 0 && count !== displayedCount) {
    setDisplayedCount(count);
  }
  const hasIssues = count > 0;
  const timing = "320ms cubic-bezier(0.2, 0, 0.2, 1)";

  return (
    <div className={animatedContainerStyle}>
      <DiagnosticsIcon status={status} size={16} duration={320} />
      <span
        className={countWindowStyle}
        data-diagnostic-count=""
        aria-hidden="true"
        style={{
          width: hasIssues
            ? `calc(${String(displayedCount).length}ch + 4px)`
            : "0px",
          transition: motionAllowed ? `width ${timing}` : "none",
        }}
      >
        <span
          className={animatedCountStyle}
          style={{
            transform: hasIssues ? "translateX(0px)" : "translateX(-14px)",
            opacity: hasIssues ? 1 : 0,
            transition: motionAllowed
              ? `transform ${timing}, opacity ${timing}`
              : "none",
          }}
        >
          {displayedCount}
        </span>
      </span>
    </div>
  );
};

interface DiagnosticsIndicatorProps {
  onClick: () => void;
  isExpanded: boolean;
}

/**
 * Shows how many issues the net has, counting the code diagnostics, the
 * composition's errors and warnings, and the ids that cannot stand together.
 * `DiagnosticsIcon` draws the status:
 * - `valid`, in green and with no count, when there is no issue
 * - `warning`, in amber with the count, when there are only warnings and
 *   hints, which leave the simulation allowed
 * - `error`, in red with the count, when there is at least one error
 */
export const DiagnosticsIndicator: React.FC<DiagnosticsIndicatorProps> = ({
  onClick,
  isExpanded,
}) => {
  const diagnostics = use(LanguageClientContext);
  // A note on the composition, such as a fused place that only accumulates,
  // is not an issue to count.
  const compositionProblems = useCompositionProblems().filter(
    ({ severity }) => severity !== "info",
  );
  // Every problem with an id is an error.
  const entityIdProblemCount = useEntityIdProblems().length;
  const totalDiagnosticsCount =
    diagnostics.totalDiagnosticsCount +
    compositionProblems.length +
    entityIdProblemCount;
  const errorDiagnosticsCount =
    diagnostics.errorDiagnosticsCount +
    compositionProblems.filter(({ severity }) => severity === "error").length +
    entityIdProblemCount;

  const hasErrors = errorDiagnosticsCount > 0;
  const hasIssues = totalDiagnosticsCount > 0;
  const motionAllowed = useHashIconMotionAllowed();
  const status = hasErrors ? "error" : hasIssues ? "warning" : "valid";

  return (
    <ToolbarButton
      tooltip="Show Diagnostics"
      onClick={onClick}
      ariaLabel={
        hasIssues
          ? `${totalDiagnosticsCount} diagnostic issues found`
          : "No diagnostic issues"
      }
      ariaExpanded={isExpanded}
      style={{
        width: "auto",
        minWidth: 32,
        flexShrink: 0,
        transition: motionAllowed ? undefined : "none",
      }}
    >
      <div
        className={iconContainerStyle({ status })}
        style={{
          transition: motionAllowed
            ? "background-color 320ms ease, color 320ms ease"
            : "none",
        }}
      >
        <AnimatedDiagnosticsContents
          count={totalDiagnosticsCount}
          status={status}
          motionAllowed={motionAllowed}
        />
      </div>
    </ToolbarButton>
  );
};
