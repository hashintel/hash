import { Box, Stack, Typography } from "@mui/material";
import { NextSeo } from "next-seo";

import { HEADER_HEIGHT } from "../../shared/layout/layout-with-header/page-header";
import { TopContextBar } from "./top-context-bar";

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
      bgcolor: "#f8fafc",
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
}: ListHeaderProps & { count?: ReactNode }) => (
  <Box sx={{ bgcolor: "common.white" }}>
    <Stack
      direction="row"
      justifyContent="space-between"
      alignItems="center"
      sx={{ pr: 4, flexWrap: "wrap", rowGap: 1 }}
    >
      <TopContextBar
        defaultCrumbIcon={null}
        crumbs={crumbs}
        breadcrumbsEndAdornment={count}
      />
      {actions}
    </Stack>
    {tabs ? (
      <Box sx={{ px: 3.5, overflowX: "auto", pb: "1px" }}>{tabs}</Box>
    ) : null}
  </Box>
);
