import { Chip } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { hint } from "../styles";

import type { ScheduleStatus } from "../schedule";

const colors = { late: "red", early: "blue", onSchedule: "green" } as const;

export const ScheduleChip = ({ status }: { status: ScheduleStatus }) => (
  <Chip
    className={css({ verticalAlign: "middle" })}
    size="xs"
    shape="round"
    color={colors[status.kind]}
  >
    {status.label}
  </Chip>
);

export const ScheduleNote = ({ status }: { status: ScheduleStatus }) =>
  status.note ? (
    <span className={hint}>
      <span className={css({ whiteSpace: "nowrap" })}>{status.note}</span>
      {status.unrecorded && ". No actual date recorded."}
    </span>
  ) : null;
