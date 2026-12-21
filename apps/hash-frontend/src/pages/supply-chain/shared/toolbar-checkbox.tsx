import { Checkbox } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import type { ReactNode } from "react";

const checkbox = css({
  color: "fg.subtle",
  whiteSpace: "nowrap",
});

/** Compact checkbox for the page-header toolbars. */
export const ToolbarCheckbox = ({
  checked,
  onChange,
  children,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
}) => {
  return (
    <Checkbox
      size="xs"
      value={checked}
      onChange={onChange}
      label={children}
      className={checkbox}
    />
  );
};
