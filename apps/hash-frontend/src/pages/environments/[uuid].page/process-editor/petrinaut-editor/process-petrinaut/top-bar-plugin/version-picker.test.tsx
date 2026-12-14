// @vitest-environment jsdom
import { ThemeProvider } from "@mui/material";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";

import { theme } from "@hashintel/design-system/theme";

import { VersionPicker } from "./version-picker";

afterEach(cleanup);

test("version of a net loaded at its full-precision time", () => {
  render(
    <ThemeProvider theme={theme}>
      <VersionPicker
        revisions={[
          { decisionTime: "2026-10-24T02:00:00.124Z", title: "Second" },
          { decisionTime: "2026-10-24T01:00:00.000Z", title: "First" },
        ]}
        loadedRevisionTime="2026-10-24T02:00:00.123500000Z"
        isDirty={false}
        onLoadRevision={() => {}}
      />
    </ThemeProvider>,
  );

  expect(screen.getByRole("button").textContent).toBe("v2");
});
