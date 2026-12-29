// @vitest-environment jsdom
import { ThemeProvider } from "@mui/material";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { theme } from "@hashintel/design-system/theme";

import { NotificationsTable } from "./notifications-table";
import { NotificationsWithLinksContext } from "./notifications-with-links-context";

vi.mock("../../shared/ui", () => ({ Link: "a", Button: "button" }));
vi.mock("./use-notification-target", () => ({
  useNotificationTarget: () => undefined,
}));
vi.mock("../../shared/notification-count-context", () => ({
  useNotificationCount: () => ({}),
}));

afterEach(cleanup);

test("keeps table headers out of the loading and empty states", () => {
  const view = (loaded: boolean) => (
    <ThemeProvider theme={theme}>
      <NotificationsWithLinksContext.Provider
        value={{ notifications: loaded ? [] : undefined, refetch: vi.fn() }}
      >
        <NotificationsTable />
      </NotificationsWithLinksContext.Provider>
    </ThemeProvider>
  );
  const { rerender } = render(view(false));
  expect(screen.queryByRole("table")).toBeNull();
  expect(screen.queryByRole("heading")).toBeNull();

  rerender(view(true));
  expect(screen.queryByRole("table")).toBeNull();
  expect(screen.getByRole("heading", { name: "No messages yet" })).toBeTruthy();
});
