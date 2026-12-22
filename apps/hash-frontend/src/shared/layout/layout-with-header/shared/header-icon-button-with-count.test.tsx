// @vitest-environment jsdom

import { ThemeProvider } from "@mui/material";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { theme } from "@hashintel/design-system/theme";

import { HeaderIconButtonWithCount } from "./header-icon-button-with-count";

vi.mock("next/router", () => ({ useRouter: () => ({ pathname: "/" }) }));
afterEach(cleanup);

test.each([
  ["Messages", "/messages", 0, "Messages"],
  ["Messages", "/messages", 3, "Messages, 3 unread"],
  ["Actions", "/actions", 0, "Actions"],
  ["Actions", "/actions", 2, "Actions, 2 pending"],
] as const)(
  "renders one named %s link with no nested button (case %#)",
  (tooltip, href, count, label) => {
    render(
      <ThemeProvider theme={theme}>
        <HeaderIconButtonWithCount
          tooltip={tooltip}
          href={href}
          count={count}
          aria-label={label}
          icon={<svg aria-hidden />}
        />
      </ThemeProvider>,
    );
    const link = screen.getByRole<HTMLAnchorElement>("link", { name: label });
    expect(link.pathname).toBe(href);
    expect(link.querySelector("button")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  },
);
