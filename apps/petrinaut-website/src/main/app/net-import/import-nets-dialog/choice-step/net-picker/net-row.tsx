import { Checkbox } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { NetSummary } from "../../shared/net-summary";

import type { StoredNet } from "../../../stored-net";

const rowStyle = css({
  display: "flex",
  transition: "[background-color 100ms ease]",
  "&:hover": { backgroundColor: "neutral.s05" },
  "& + &": { borderTop: "[1px solid {colors.neutral.s20}]" },
  // A long list draws only the rows near the part in view.
  contentVisibility: "auto",
  containIntrinsicSize: "[auto 57px]",
});

/** The checkbox is the whole row: its label carries the net, so a click anywhere ticks it. */
const checkboxStyle = css({
  flex: "[1]",
  minWidth: "[0]",
  paddingBlock: "2",
  paddingInline: "3",
  "& [data-part=label]": { flex: "[1]", minWidth: "[0]" },
});

const summaryStyle = css({
  display: "block",
  minWidth: "[0]",
  transition: "[opacity 140ms ease]",
  "&[data-picked=false]": { opacity: "[0.5]" },
  _motionReduce: { transition: "[none]" },
});

/** One net of the list, ticked when it will be imported. */
export const NetRow = ({
  net,
  picked,
  now,
  onPick,
}: {
  net: StoredNet;
  picked: boolean;
  now: number;
  onPick: (picked: boolean) => void;
}) => (
  <li className={rowStyle}>
    <Checkbox
      className={checkboxStyle}
      label={
        <span className={summaryStyle} data-picked={picked}>
          <NetSummary net={net} now={now} />
        </span>
      }
      labelAlign="center"
      onChange={onPick}
      size="sm"
      value={picked}
    />
  </li>
);
