import { Box, Skeleton, Stack, Typography } from "@mui/material";
import { format, isThisYear, isToday, isYesterday } from "date-fns";

import { ChevronRightRegularIcon } from "../../shared/icons/chevron-right-regular-icon";
import { Link } from "../../shared/ui/link";
import { HomeTileHandle } from "./home-grid";

import type { ReactNode } from "react";

export const DashboardSection = ({
  title,
  href,
  children,
}: {
  title: string;
  href?: string;
  children: ReactNode;
}) => (
  <Stack component="section" gap={1.5} minWidth={0}>
    <Stack direction="row" alignItems="center" justifyContent="space-between">
      <Stack direction="row" alignItems="center">
        <HomeTileHandle title={title} />
        <Typography
          component="h2"
          sx={{ fontSize: 18, fontWeight: 600, color: "gray.90" }}
        >
          {title}
        </Typography>
      </Stack>
      {href && (
        <Link
          href={href}
          aria-label={`View all ${title.toLowerCase()}`}
          sx={{ fontSize: 13, fontWeight: 500, textDecoration: "none" }}
        >
          View all
        </Link>
      )}
    </Stack>
    <Stack
      divider={
        <Box sx={{ borderBottom: "1px solid", borderColor: "gray.20" }} />
      }
      sx={{
        border: "1px solid",
        borderColor: "gray.20",
        borderRadius: 2,
        overflow: "hidden",
        bgcolor: "white",
      }}
    >
      {children}
    </Stack>
  </Stack>
);

export const SectionStatus = ({
  loading,
  children,
}: {
  loading?: boolean;
  children?: ReactNode;
}) => (
  <Box
    role="status"
    sx={{ bgcolor: "gray.10", px: 2.25, py: 2, fontSize: 14, color: "gray.60" }}
  >
    {loading ? <Skeleton aria-label="Loading" width="65%" /> : children}
  </Box>
);

export const ShortDate = ({ value }: { value: string }) => {
  const date = new Date(value);
  const label = isToday(date)
    ? format(date, "h:mm a")
    : isYesterday(date)
      ? "Yesterday"
      : format(date, isThisYear(date) ? "MMM d" : "MMM d, yyyy");
  return (
    <Box
      component="time"
      dateTime={value}
      title={format(date, "PPpp")}
      sx={{ whiteSpace: "nowrap", color: "gray.60", fontSize: 12 }}
    >
      {label}
    </Box>
  );
};

export const DashboardRow = ({
  title,
  href,
  icon,
  detail,
  aside,
  onClick,
}: {
  title: ReactNode;
  href: string;
  icon?: ReactNode;
  detail?: ReactNode;
  aside?: ReactNode;
  onClick?: () => void;
}) => (
  <Link
    noLinkStyle
    href={href}
    onClick={onClick}
    sx={{
      display: "block",
      "&:hover, &:focus-visible": {
        backgroundColor: "gray.10",
        "& .row-title": { color: "blue.70" },
      },
      "&:focus-visible": { outlineOffset: -2 },
    }}
  >
    <Stack
      direction="row"
      alignItems="center"
      gap={1.5}
      sx={{ px: 2.25, py: 1.25, minHeight: 52 }}
    >
      {!!icon && (
        <Stack
          alignItems="center"
          justifyContent="center"
          sx={{
            color: "blue.70",
            bgcolor: "blue.10",
            borderRadius: 1.5,
            width: 32,
            height: 32,
            flexShrink: 0,
            "& svg": { fontSize: 16, fill: "currentColor" },
          }}
        >
          {icon}
        </Stack>
      )}
      <Stack minWidth={0} flex={1} gap={0.25}>
        <Typography
          component="span"
          className="row-title"
          sx={{
            fontSize: 14,
            fontWeight: 500,
            color: "gray.80",
            lineHeight: 1.5,
            overflowWrap: "anywhere",
          }}
        >
          {title}
        </Typography>
        {!!detail && (
          <Typography
            component="span"
            sx={{ fontSize: 13, color: "gray.60", overflowWrap: "anywhere" }}
          >
            {detail}
          </Typography>
        )}
      </Stack>
      {aside}
      <ChevronRightRegularIcon sx={{ fontSize: 12, fill: "gray.40" }} />
    </Stack>
  </Link>
);
