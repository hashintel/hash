import { chipClasses } from "@mui/material";

import type { SxProps, Theme } from "@mui/material";

const dsFilterChipHeight = "26px";
export const dsFilterChipTextSx = { fontSize: 14, lineHeight: "18px" } as const;

const basePillSx = {
  height: dsFilterChipHeight,
  borderRadius: "4px",
  background: ({ palette }: Theme) => palette.gray[5],
  [`.${chipClasses.label}`]: {
    ...dsFilterChipTextSx,
    color: ({ palette }: Theme) => palette.gray[70],
  },
} satisfies SxProps<Theme>;

export const defaultPillSx: SxProps<Theme> = {
  ...basePillSx,
  border: ({ palette }: Theme) => `1px solid ${palette.gray[30]}`,
};

export const headerIconSx = {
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
} satisfies SxProps<Theme>;

export const iconPillSx: SxProps<Theme> = {
  ...basePillSx,
  border: ({ palette }: Theme) => `1px solid ${palette.gray[30]}`,
  width: 30,
  padding: 0,
  display: "inline-flex",
  svg: {
    fontSize: 12,
    color: ({ palette }: Theme) => palette.common.black,
  },
  "&:hover": {
    background: ({ palette }: Theme) => palette.gray[30],
  },
};

export const activePillSx: SxProps<Theme> = {
  height: dsFilterChipHeight,
  borderRadius: "4px",
  border: ({ palette }: Theme) => `1px solid ${palette.blue[40]}`,
  background: ({ palette }: Theme) => palette.blue[15],
  [`.${chipClasses.label}`]: {
    ...dsFilterChipTextSx,
    color: ({ palette }: Theme) => palette.blue[90],
  },
  "&:hover": {
    background: ({ palette }: Theme) => palette.blue[20],
  },
};
