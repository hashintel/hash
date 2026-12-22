import { Box, Stack, Typography } from "@mui/material";
import { format } from "date-fns";
import { NextSeo } from "next-seo";
import { useState } from "react";

import { Button, Checkbox } from "@hashintel/ds-components";

import { useUpdateAuthenticatedUser } from "../../components/hooks/use-update-authenticated-user";
import { CalendarDayRegularIcon } from "../../shared/icons/calendar-day-regular-icon";
import {
  defaultHomeSections,
  useUserPreferences,
} from "../../shared/use-user-preferences";
import { useAuthenticatedUser } from "../shared/auth-info-context";
import { DsComponentsScope } from "../shared/ds-components-scope";
import { useEnabledSections } from "../shared/use-enabled-sections";
import { Inbox } from "./inbox";
import { Environments, Flows } from "./recent-work";
import { WebSummary } from "./web-summary";

import type { HomeSections } from "../../shared/use-user-preferences";

export const LoggedIn = () => {
  const { authenticatedUser } = useAuthenticatedUser();
  const enabled = useEnabledSections();
  const { homeSections = defaultHomeSections } = useUserPreferences();
  const [draft, setDraft] = useState<HomeSections>();
  const [failed, setFailed] = useState(false);
  const [updateUser, { loading }] = useUpdateAuthenticatedUser();
  const selected = draft ?? homeSections;
  const sections = [
    { id: "inbox", label: "Inbox", available: true, content: <Inbox /> },
    {
      id: "flows",
      label: "Flows",
      available: enabled.processes,
      content: <Flows />,
    },
    {
      id: "environments",
      label: "Environments",
      available: enabled.environments,
      content: <Environments />,
    },
    {
      id: "webs",
      label: "Your webs",
      available: true,
      content: <WebSummary />,
    },
  ] as const;
  const available = sections.filter((section) => section.available);
  const visible = available.filter(({ id }) => selected[id]);
  const save = async () => {
    if (!draft || loading) {
      return;
    }
    setFailed(false);
    try {
      const result = await updateUser({ preferences: { homeSections: draft } });
      if (result.errors?.length) {
        setFailed(true);
      } else {
        setDraft(undefined);
      }
    } catch {
      setFailed(true);
    }
  };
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
        <Stack direction="row" alignItems="center" gap={2}>
          <Stack
            direction="row"
            gap={1}
            alignItems="center"
            sx={{ color: "gray.60", fontSize: 14 }}
          >
            <CalendarDayRegularIcon
              sx={{ fontSize: 15, fill: "currentColor" }}
            />
            {format(new Date(), "EEEE, MMMM d")}
          </Stack>
          {!draft && (
            <DsComponentsScope>
              <Button
                size="sm"
                tone="neutral"
                variant="subtle"
                iconName="sliders"
                onClick={() => {
                  setDraft(homeSections);
                  setFailed(false);
                }}
              >
                Customize
              </Button>
            </DsComponentsScope>
          )}
        </Stack>
      </Stack>
      {draft && (
        <DsComponentsScope>
          <Stack
            gap={2}
            sx={{
              bgcolor: "gray.10",
              border: "1px solid",
              borderColor: "gray.20",
              borderRadius: 2,
              p: 2,
            }}
          >
            <Stack direction="row" flexWrap="wrap" gap={2} alignItems="center">
              <Typography
                component="h2"
                sx={{ fontSize: 14, fontWeight: 600, mr: "auto" }}
              >
                Show on your homepage
              </Typography>
              <Button
                size="sm"
                variant="ghost"
                tone="neutral"
                disabled={loading}
                onClick={() => setDraft(defaultHomeSections)}
              >
                Reset to defaults
              </Button>
            </Stack>
            <Stack
              direction="row"
              alignItems="center"
              flexWrap="wrap"
              gap={2.5}
            >
              {available.map(({ id, label }) => (
                <Checkbox
                  key={id}
                  label={label}
                  value={draft[id]}
                  disabled={loading}
                  onChange={(checked) => setDraft({ ...draft, [id]: checked })}
                />
              ))}
              <Stack direction="row" gap={1} ml="auto">
                <Button
                  size="sm"
                  tone="neutral"
                  variant="ghost"
                  disabled={loading}
                  onClick={() => setDraft(undefined)}
                >
                  Cancel
                </Button>
                <Button
                  size="sm"
                  tone="brand"
                  disabled={!visible.length}
                  loading={loading}
                  onClick={() => {
                    void save();
                  }}
                >
                  Save
                </Button>
              </Stack>
            </Stack>
            {failed && (
              <Typography role="alert" sx={{ fontSize: 14 }}>
                Couldn’t save your homepage. Try again.
              </Typography>
            )}
          </Stack>
        </DsComponentsScope>
      )}
      {!visible.length && (
        <Typography role="status">
          Choose a section to show on your homepage.
        </Typography>
      )}
      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: {
            xs: "minmax(0, 1fr)",
            lg:
              visible.length > 1
                ? "minmax(0, 1.2fr) minmax(0, 1fr)"
                : "minmax(0,1fr)",
          },
          gap: 3.5,
          alignItems: "start",
        }}
      >
        {visible.length > 0 && (
          <Stack minWidth={0} gap={3.5}>
            {visible[0]?.content}
            {visible[3]?.content}
          </Stack>
        )}
        {visible.length > 1 && (
          <Stack minWidth={0} gap={3.5}>
            {visible[1]?.content}
            {visible[2]?.content}
          </Stack>
        )}
      </Box>
    </Stack>
  );
};
