import { Tooltip } from "@mui/material";

import { IconButton } from "@hashintel/design-system";

import { MagnifyingGlassRegularIcon } from "../../../shared/icons/magnifying-glass-regular-icon";
import { headerIconSx, iconPillSx } from "./pill-styles";

import type { FunctionComponent } from "react";

export const SearchPill: FunctionComponent<{
  inHeader?: boolean;
  title: string;
  onClick: () => void;
}> = ({ title, onClick, inHeader }) => (
  <Tooltip title={title} placement="top">
    <IconButton
      onClick={onClick}
      aria-label={title}
      sx={inHeader ? headerIconSx : iconPillSx}
    >
      <MagnifyingGlassRegularIcon />
    </IconButton>
  </Tooltip>
);
