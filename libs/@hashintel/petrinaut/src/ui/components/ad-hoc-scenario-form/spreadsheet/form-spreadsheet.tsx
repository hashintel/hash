/**
 * @layerRoot ui.adhoc-form.spreadsheet
 * @role The state-agnostic spreadsheet grammar the form's tables compose: shell, gutter cells and menus, phantom add-lines, row selection
 *
 * The bordered table shell every form spreadsheet renders into: the scroll
 * container that registers as a member of the enclosing worksheet stack,
 * and the table with the form's fixed layout. The rows inside stay the
 * owning table's business.
 *
 * Nothing in this folder knows `AdHocScenarioState` — that is what keeps
 * the tables thin and the grammar reusable.
 */

import { css, cx } from "@hashintel/ds-helpers/css";

import {
  fieldsContainerStyle,
  fieldsTableStyle,
  tableContainerStyle,
  tableStyle,
} from "./form-table";

import type { ReactNode } from "react";

// The raised tone washes the whole grid a step darker, so a primary
// spreadsheet (the token table) reads heavier than the plain-toned blocks
// beside it (a place's Variables).
const raisedContainerStyle = css({
  backgroundColor: "neutral.s05",
});

// The light frame is one step quieter than the regular one, so an auxiliary
// table (a place's local Variables) recedes next to the actual data.
const lightFrameContainerStyle = css({
  borderColor: "[{colors.neutral.a35}!]",
});

export interface FormSpreadsheetProps {
  /** Registers the container with the owning table's worksheet hook
   * (`useFocusGrid`/`useFocusStops` attach). */
  attach?: (element: HTMLDivElement | null) => void;
  ariaLabel?: string;
  /** "light" softens the outer border for auxiliary tables. */
  frame?: "regular" | "light";
  /** "raised" darkens the grid a step; "plain" (default) stays white. */
  tone?: "plain" | "raised";
  /**
   * "fields" drops the frame and the cell delimitations: each row is a
   * label and one boxed value, like the initial state's place lines.
   */
  layout?: "grid" | "fields";
  children: ReactNode;
}

export const FormSpreadsheet: React.FC<FormSpreadsheetProps> = ({
  attach,
  ariaLabel,
  frame = "regular",
  tone = "plain",
  layout = "grid",
  children,
}) => (
  <div
    ref={attach}
    className={cx(
      tableContainerStyle,
      frame === "light" && lightFrameContainerStyle,
      tone === "raised" && raisedContainerStyle,
      layout === "fields" && fieldsContainerStyle,
    )}
    aria-label={ariaLabel}
  >
    <table className={cx(tableStyle, layout === "fields" && fieldsTableStyle)}>
      {children}
    </table>
  </div>
);
