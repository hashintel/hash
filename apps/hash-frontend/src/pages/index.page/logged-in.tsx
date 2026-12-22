import { Box, Stack, Typography } from "@mui/material";
import { format } from "date-fns";
import { NextSeo } from "next-seo";

import { CalendarDayRegularIcon } from "../../shared/icons/calendar-day-regular-icon";
import { useAuthenticatedUser } from "../shared/auth-info-context";
import { useEnabledSections } from "../shared/use-enabled-sections";
import { Inbox } from "./inbox";
import { Environments, Processes } from "./recent-work";
import { WebSummary } from "./web-summary";

export const LoggedIn = () => {
  const { authenticatedUser } = useAuthenticatedUser();
  const enabled = useEnabledSections();
  return (
    <Stack
      sx={{
        width: "100%",
        maxWidth: 1220,
        px: { xs: 2, sm: 4, lg: 6 },
        py: { xs: 3, lg: 4 },
        gap: 3.5,
      }}
    >
      <NextSeo title="Home" />
      <Stack
        direction="row"
        alignItems="center"
        flexWrap="wrap"
        justifyContent="space-between"
        gap={1}
      >
        <Typography
          component="h1"
          sx={{
            fontWeight: 600,
            fontSize: { xs: 24, md: 30 },
            color: "gray.90",
            overflowWrap: "anywhere",
          }}
        >
          Welcome back
          {authenticatedUser.displayName
            ? `, ${authenticatedUser.displayName}`
            : ""}
        </Typography>
        <Stack
          direction="row"
          gap={1}
          alignItems="center"
          sx={{ color: "gray.60", fontSize: 14 }}
        >
          <CalendarDayRegularIcon sx={{ fontSize: 15, fill: "currentColor" }} />
          {format(new Date(), "EEEE, MMMM d")}
        </Stack>
      </Stack>
      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: {
            xs: "minmax(0, 1fr)",
            lg: "minmax(0, 1.2fr) minmax(0, 1fr)",
          },
          gap: 3.5,
          alignItems: "start",
        }}
      >
        <Stack minWidth={0} gap={3.5}>
          <Inbox />
          {enabled.processes && <Processes />}
        </Stack>
        <Stack minWidth={0} gap={3.5}>
          <WebSummary />
          {enabled.environments && <Environments />}
        </Stack>
      </Box>
    </Stack>
  );
};
