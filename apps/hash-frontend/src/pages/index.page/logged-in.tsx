import { Box, Stack, Typography } from "@mui/material";
import { format } from "date-fns";
import { NextSeo } from "next-seo";
import { useRef, useState } from "react";

import { Button, Popover, Toggle } from "@hashintel/ds-components";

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
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [failed, setFailed] = useState(false);
  const [updateUser] = useUpdateAuthenticatedUser();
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
  const visible = available.filter(({ id }) => homeSections[id]);
  const save = async (changes: Partial<HomeSections>) => {
    setFailed(false);
    try {
      const result = await updateUser({
        preferences: { homeSections: changes },
      });
      if (result.errors?.length) {
        setFailed(true);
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
          <DsComponentsScope>
            <Button
              ref={triggerRef}
              size="sm"
              variant="ghost"
              iconName="sliders"
              aria-expanded={open}
              aria-haspopup="dialog"
              pressed={open}
              onClick={() => setOpen(!open)}
            >
              Customize
            </Button>
            {open && (
              <Popover
                triggerRef={triggerRef}
                position="bottom-end"
                onClose={() => setOpen(false)}
              >
                <Popover.Container>
                  <Popover.Body withPadding={false}>
                    <Stack
                      sx={{
                        width: "min(288px, calc(100vw - 32px))",
                        maxHeight: "75vh",
                        overflowY: "auto",
                        fontSize: 14,
                        color: "gray.80",
                      }}
                    >
                      <Stack
                        gap={1.75}
                        p={2}
                        sx={{
                          "& > label": {
                            minWidth: "100%",
                            justifyContent: "space-between",
                          },
                        }}
                      >
                        <Typography
                          sx={{
                            fontSize: 13,
                            fontWeight: 500,
                            color: "gray.60",
                          }}
                        >
                          Show on Home
                        </Typography>
                        {available.map(({ id, label }) => (
                          <Toggle
                            key={id}
                            labelOffText={label}
                            size="sm"
                            tone="brand"
                            value={homeSections[id]}
                            onChange={(checked) => {
                              void save({ [id]: checked });
                            }}
                          />
                        ))}
                      </Stack>
                      <Box
                        sx={{
                          borderTop: "1px solid",
                          borderColor: "gray.20",
                          p: 1,
                        }}
                      >
                        <Button
                          size="sm"
                          variant="ghost"
                          tone="neutral"
                          onClick={() => {
                            void save(defaultHomeSections);
                          }}
                        >
                          Reset to defaults
                        </Button>
                      </Box>
                    </Stack>
                  </Popover.Body>
                </Popover.Container>
              </Popover>
            )}
          </DsComponentsScope>
        </Stack>
      </Stack>
      {failed && (
        <Typography role="alert" sx={{ fontSize: 14 }}>
          Couldn’t save your homepage. Try again.
        </Typography>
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
