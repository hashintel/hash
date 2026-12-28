import { format, isSameDay, isSameYear, subDays } from "date-fns";

import { css } from "@hashintel/ds-helpers/css";

export const box = css({
  borderWidth: "1px",
  borderStyle: "solid",
  borderColor: "bd.subtle",
  borderRadius: "2xl",
  overflow: "hidden",
  bg: "bgSolid.min",
});
export const table = css({
  width: "full",
  /* So that the columns keep their widths while a search narrows the rows. */
  tableLayout: "fixed",
  borderCollapse: "collapse",
  textStyle: "sm",
  "& th": {
    height: "8",
    px: "3",
    textAlign: "left",
    textStyle: "xs",
    fontWeight: "medium",
    color: "fg.muted",
    bg: "bgSolid.surface",
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: "bd.subtle",
  },
  "& td": {
    height: "12",
    px: "3",
    fontWeight: "medium",
    color: "fg.muted",
    whiteSpace: "nowrap",
    fontVariantNumeric: "tabular-nums",
    borderBottomWidth: "1px",
    borderBottomStyle: "solid",
    borderBottomColor: "bd.subtle",
  },
  "& tr:last-child td": { borderBottomWidth: "[0]" },
  "& th:first-child, & td:first-child": { pl: "6" },
});
export const openableRow = css({
  cursor: "pointer",
  _hover: { bg: "bg.surface.hover" },
});
export const nameText = css({ color: "fg.heading", whiteSpace: "normal" });
export const formatEditTime = (date: Date, now: Date) => {
  if (isSameDay(date, now)) {
    return `Today, ${format(date, "HH:mm")}`;
  }

  if (isSameDay(date, subDays(now, 1))) {
    return "Yesterday";
  }

  return format(date, isSameYear(date, now) ? "d MMM" : "d MMM yyyy");
};

export const content = css({
  display: "flex",
  flexDirection: "column",
  gap: "8",
  p: "12",
});
export const loading = css({
  display: "flex",
  justifyContent: "center",
  py: "24",
});
