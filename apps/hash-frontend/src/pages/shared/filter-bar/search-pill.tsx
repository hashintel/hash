import { Tooltip } from "@mui/material";

import { IconButton } from "@hashintel/design-system";

import { MagnifyingGlassRegularIcon } from "../../../shared/icons/magnifying-glass-regular-icon";
import { iconPillSx } from "./pill-styles";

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
      sx={
        inHeader
          ? {
              width: 28,
              height: 28,
              padding: 0,
              color: "gray.60",
              background: "transparent",
              "& svg": { fontSize: 14, color: "inherit" },
              "&:hover, &:focus-visible": {
                color: "blue.70",
                background: "transparent",
              },
            }
          : iconPillSx
      }
    >
      <MagnifyingGlassRegularIcon />
    </IconButton>
  </Tooltip>
);
