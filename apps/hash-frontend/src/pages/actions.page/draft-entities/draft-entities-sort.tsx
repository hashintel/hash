import {
  Box,
  inputBaseClasses,
  selectClasses,
  Typography,
} from "@mui/material";

import { BarsSortRegularIcon } from "../../../shared/icons/bars-sort-regular-icon";
import { MenuItem } from "../../../shared/ui";
import { InlineSelect } from "../../shared/inline-select";

import type { FunctionComponent } from "react";

export type SortOrder = "created-at-asc" | "created-at-desc";

const sortOrderHumanReadable: Record<SortOrder, string> = {
  "created-at-asc": "creation date/time (oldest first)",
  "created-at-desc": "creation date/time (newest first)",
};

export const DraftEntitiesSort: FunctionComponent<{
  sortOrder: SortOrder;
  setSortOrder: (sortOrder: SortOrder) => void;
}> = ({ sortOrder, setSortOrder }) => (
  <Box
    display="flex"
    alignItems="center"
    columnGap={0.5}
    sx={{
      "> div": {
        [`.${selectClasses.select}.${inputBaseClasses.input}`]: {
          fontSize: 14,
          height: 14,
        },
      },
    }}
  >
    <Typography
      sx={{
        fontSize: 14,
        fontWeight: 500,
        color: ({ palette }) => palette.gray[70],
        lineHeight: 1,
      }}
    >
      <BarsSortRegularIcon
        sx={{
          fontSize: 14,
          marginRight: 0.5,
          position: "relative",
          top: 2,
        }}
      />
      Sort by
    </Typography>
    <InlineSelect
      value={sortOrder}
      onChange={({ target }) => setSortOrder(target.value as SortOrder)}
    >
      {Object.entries(sortOrderHumanReadable).map(([value, label]) => (
        <MenuItem key={value} value={value}>
          {label}
        </MenuItem>
      ))}
    </InlineSelect>
  </Box>
);
