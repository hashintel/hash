import { Box, buttonClasses, Stack, Typography } from "@mui/material";
import { NextSeo } from "next-seo";

import { HEADER_HEIGHT } from "../../shared/layout/layout-with-header/page-header";
import { TOP_CONTEXT_BAR_HEIGHT, TopContextBar } from "./top-context-bar";

import type { Breadcrumb } from "./breadcrumbs";
import type { ReactNode } from "react";

export const ListPage = ({
  title,
  children,
}: {
  title: string;
  children: ReactNode;
}) => (
  <Box
    sx={{
      bgcolor: "common.white",
      minHeight: `calc(100vh - ${HEADER_HEIGHT}px)`,
    }}
  >
    <NextSeo title={title} />
    <Typography
      component="h1"
      sx={{
        position: "absolute",
        width: "1px",
        height: "1px",
        overflow: "hidden",
        clipPath: "inset(50%)",
      }}
    >
      {title}
    </Typography>
    {children}
  </Box>
);

export type ListHeaderProps = {
  crumbs: Breadcrumb[];
  actions: ReactNode;
  tabs?: ReactNode;
};

export const ListHeader = ({
  crumbs,
  actions,
  tabs,
  count,
  tableActions,
}: ListHeaderProps & { count?: ReactNode; tableActions?: ReactNode }) => (
  <Box sx={{ bgcolor: ({ palette }) => palette.gray[5] }}>
    <Stack
      direction="row"
      justifyContent="space-between"
      alignItems="center"
      sx={{ flexWrap: "wrap" }}
    >
      <TopContextBar
        defaultCrumbIcon={null}
        crumbs={crumbs}
        breadcrumbsEndAdornment={
          <Stack
            direction="row"
            alignItems="center"
            gap={0.5}
            sx={{ ml: -0.75 }}
          >
            {count}
          </Stack>
        }
        sx={{
          background: "transparent",
          maxWidth: "100%",
          height: "auto",
          minHeight: TOP_CONTEXT_BAR_HEIGHT,
          pr: 2,
        }}
      />
      <Stack
        role="group"
        aria-label="List actions"
        direction="row"
        alignItems="center"
        justifyContent="flex-end"
        sx={{
          ml: "auto",
          pr: { xs: 2, md: 4 },
          minHeight: TOP_CONTEXT_BAR_HEIGHT,
          flexWrap: "wrap",
          columnGap: { xs: 1.5, md: 3 },
          rowGap: 1,
          [`& .${buttonClasses.root}`]: { backgroundColor: "transparent" },
        }}
      >
        {actions}
        {tableActions}
      </Stack>
    </Stack>
    {tabs ? (
      <Box sx={{ px: 3.5, overflowX: "auto", pb: "1px" }}>{tabs}</Box>
    ) : null}
  </Box>
);
