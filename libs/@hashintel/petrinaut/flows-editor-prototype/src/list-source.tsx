/**
 * For each's List field (FE-COUNT-HOVER, 30 Nov): the source step's 32 px hue tile, the step's own line on line one and
 * its kind on line two, each on one line cut at the end. The item count shows on hover ("20 suppliers in the last
 * run"). With no list, a grey tile and "Choose a list" over "From an earlier step"; with the list's step deleted, a red
 * alert tile, the step's last name greyed and "Step deleted" in red. A run shows the earlier block read-only: the
 * output's name and count on line one, the step's name on line two.
 */
import { CircleAlert } from "lucide-react";

import { Icon, type IconName, Tooltip } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { suppliers } from "./run-history";
import { StepTile } from "./ref-path";

import type { StepInputSource } from "./engine";
import type { RefLook } from "./ref-path";

/** MOCK: how many items the list held in the flow's last run; only Find active suppliers has runs. */
export const lastRunCount = (source: StepInputSource | undefined) =>
  source?.kind === "step-output" && source.stepId === "findSuppliers"
    ? suppliers.length
    : undefined;

const blockStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "3",
  width: "[100%]",
  minWidth: "[0]",
  paddingY: "1.5",
  paddingLeft: "1.5",
  paddingRight: "2.5",
  borderWidth: "thin",
  borderStyle: "solid",
  borderColor: "neutral.bd.solid",
  borderRadius: "lg",
  backgroundColor: "neutral.bgSolid.min",
  textAlign: "left",
  cursor: "pointer",
  _hover: { borderColor: "neutral.bd.strong" },
  _focusVisible: { outline: "[2px solid var(--flows-sel-border)]" },
  "& > svg": { color: "neutral.fg.muted", flexShrink: 0 },
  "&[data-read-only]": {
    paddingY: "0",
    paddingLeft: "0",
    paddingRight: "0",
    borderColor: "[transparent]",
    backgroundColor: "[transparent]",
    cursor: "default",
  },
});

/** The tile sits on the ink of both lines, 2.5 px under the block's top. */
const inkOffsetStyle = css({ alignSelf: "flex-start", marginTop: "[2.5px]" });

/** The two lines are centred in the block; the tile sits on the ink of both lines (cap top of line 1 to baseline of line 2). */
const linesStyle = css({
  flex: "1",
  minWidth: "[0]",
  display: "flex",
  flexDirection: "column",
  alignSelf: "center",
});

const lineOneStyle = css({
  textStyle: "sm",
  lineHeight: "[20px]",
  color: "neutral.fg.heading",
  overflowWrap: "anywhere",
  "&[data-placeholder]": { color: "neutral.fg.muted" },
  "&[data-cut]": {
    overflowWrap: "normal",
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
});

const countStyle = css({ color: "neutral.fg.muted" });

const lineTwoStyle = css({
  textStyle: "xs",
  lineHeight: "[16px]",
  color: "neutral.fg.muted",
  overflowWrap: "anywhere",
  "&[data-cut]": {
    overflowWrap: "normal",
    whiteSpace: "nowrap",
    overflow: "hidden",
    textOverflow: "ellipsis",
  },
  "&[data-deleted]": { color: "red.fg.link" },
});

const tipTriggerStyle = css({ "&[class]": { display: "block", width: "[100%]" } });

export const ListSourceBlock = ({
  look,
  count,
  failed,
  kind,
  plural,
  deletedLabel,
  readOnly = false,
  onClick,
}: {
  /** The picked list, or null when none is picked yet. */
  look: RefLook | null;
  count?: number;
  /** A run's failed items, after the count. */
  failed?: number;
  /** The list step's kind, line two ("Find entities"). Unset, the block keeps the run's layout. */
  kind?: string;
  /** What the items are called, lower case and plural ("suppliers"), for the count's hover. */
  plural?: string;
  /** The list's step was deleted: its last own line, shown greyed over "Step deleted". */
  deletedLabel?: string;
  readOnly?: boolean;
  onClick?: () => void;
}) => {
  const named = kind !== undefined;
  const deleted = deletedLabel !== undefined;
  const icon: IconName = look ? look.icon : "asterisk";
  const content = (
    <>
      {deleted ? (
        <StepTile
          icon={<CircleAlert size={18} strokeWidth={1.5} />}
          size={32}
          tint={{
            background: "var(--colors-neutral-bg-solid-surface-active)",
            color: "var(--colors-red-fg-link)",
          }}
          className={inkOffsetStyle}
        />
      ) : (
        <StepTile
          icon={icon}
          size={32}
          tint={
            look
              ? undefined
              : {
                  background: "var(--colors-neutral-bg-solid-surface-active)",
                  color: "var(--colors-neutral-fg-muted)",
                }
          }
          className={inkOffsetStyle}
        />
      )}
      <span className={linesStyle}>
        <span
          className={lineOneStyle}
          data-placeholder={look && !deleted ? undefined : ""}
          data-cut={named || undefined}
        >
          {deleted ? (
            deletedLabel
          ) : look ? (
            named ? (
              look.step
            ) : (
              <>
                {look.output}
                {count === undefined ? null : (
                  <span className={countStyle}>
                    {`, ${count}`}
                    {failed ? `, ${failed} failed` : ""}
                  </span>
                )}
              </>
            )
          ) : (
            "Choose a list"
          )}
        </span>
        <span
          className={lineTwoStyle}
          data-cut={named || undefined}
          data-deleted={deleted || undefined}
        >
          {deleted
            ? "Step deleted"
            : look
              ? (kind ?? look.step)
              : "From an earlier step"}
        </span>
      </span>
      {readOnly ? null : <Icon name="chevronDown" size="sm" />}
    </>
  );
  const block = readOnly ? (
    <span className={blockStyle} data-read-only="" data-list-source>
      {content}
    </span>
  ) : (
    <button type="button" className={blockStyle} onClick={onClick} data-list-source>
      {content}
    </button>
  );
  return named && look && !deleted && count !== undefined ? (
    <Tooltip
      content={`${count} ${plural ?? "items"} in the last run`}
      position="bottom-start"
      className={tipTriggerStyle}
    >
      {block}
    </Tooltip>
  ) : (
    block
  );
};
