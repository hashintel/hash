import { Form } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import type { ReactNode } from "react";

const area = css({
  display: "grid",
  gridTemplateColumns: "subgrid",
  "&:not(:last-child)": { marginBottom: "5" },
});
const fields = css({
  gridColumn: "[1 / -1]",
  gridTemplateColumns: "subgrid",
  columnGap: "[inherit]",
});

/** One input's field in a panel's `Form.Section`, with any that go with it, lined up with the others'. */
export const PanelField = ({
  onFocus,
  children,
}: {
  /** Focus is in the field, or in a menu it opened, as React passes on a menu's focus to what renders it. */
  onFocus: () => void;
  children: ReactNode;
}) => (
  <div className={area} data-panel-field="" onFocus={onFocus}>
    <Form.Section className={fields}>{children}</Form.Section>
  </div>
);
