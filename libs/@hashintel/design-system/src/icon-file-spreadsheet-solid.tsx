import { HashSvgIcon } from "./hash-svg-icon";

import type { SvgIconProps } from "@mui/material";
import type { FunctionComponent } from "react";

export const SpreadsheetFileSolidIcon: FunctionComponent<SvgIconProps> = (
  props,
) => {
  return (
    <HashSvgIcon
      width="384"
      height="512"
      fill="none"
      {...props}
      variant="filled"
      icon="fileSpreadsheet"
    />
  );
};
