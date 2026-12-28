import { Stack, Typography } from "@mui/material";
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
import { HomeGrid } from "./home-grid";
import { Inbox } from "./inbox";
import { Environments, Flows } from "./recent-work";
import { WebSummary } from "./web-summary";

import type { UserPreferencesUpdate } from "../../shared/use-user-preferences";

export const LoggedIn = () => {
  const { authenticatedUser } = useAuthenticatedUser();
  const enabled = useEnabledSections();
  const { homeSections = defaultHomeSections, homeLayout } =
    useUserPreferences();
  const triggerRef = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [editing, setEditing] = useState(false);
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
  const save = async (
    preferences: Pick<UserPreferencesUpdate, "homeSections" | "homeLayout">,
  ) => {
    setFailed(false);
    try {
      const result = await updateUser({ preferences });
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
          {editing ? (
            <>
              <Typography sx={{ fontSize: 14, color: "gray.60" }}>
                Drag one tile onto another to swap them
              </Typography>
              <DsComponentsScope>
                <Button
                  size="sm"
                  iconName="check"
                  variant="solid"
                  tone="brand"
                  onClick={() => setEditing(false)}
                >
                  Done
                </Button>
              </DsComponentsScope>
            </>
          ) : (
            <>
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
                                  void save({
                                    homeSections: { [id]: checked },
                                  });
                                }}
                              />
                            ))}
                          </Stack>
                          <Stack
                            alignItems="flex-start"
                            gap={0.5}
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
                              iconName="gripVertical"
                              disabled={visible.length < 2}
                              onClick={() => {
                                setOpen(false);
                                setEditing(true);
                              }}
                            >
                              Allow repositioning tiles
                            </Button>
                            <Button
                              size="sm"
                              variant="ghost"
                              tone="neutral"
                              iconName="rotateLeft"
                              onClick={() => {
                                void save({
                                  homeSections: defaultHomeSections,
                                  homeLayout: null,
                                });
                              }}
                            >
                              Reset to defaults
                            </Button>
                          </Stack>
                        </Stack>
                      </Popover.Body>
                    </Popover.Container>
                  </Popover>
                )}
              </DsComponentsScope>
            </>
          )}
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
      <HomeGrid
        sections={visible}
        editing={editing}
        savedLayout={homeLayout}
        onChange={(layout) => {
          void save({ homeLayout: layout });
        }}
      />
    </Stack>
  );
};
