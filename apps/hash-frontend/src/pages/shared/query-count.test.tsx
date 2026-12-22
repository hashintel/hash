// @vitest-environment jsdom
import { ThemeProvider } from "@mui/material";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, test } from "vitest";

import { theme } from "@hashintel/design-system/theme";
import { formatNumber } from "@local/hash-isomorphic-utils/format-number";

import { QueryCount } from "./query-count";

afterEach(cleanup);

const chip = (count: number | undefined, loading: boolean) => (
  <ThemeProvider theme={theme}>
    <QueryCount
      compact
      count={count}
      loading={loading}
      noun={{ singular: "type", plural: "types" }}
    />
  </ThemeProvider>
);

test("retains the chip and its previous width while the query clears its count", () => {
  const { rerender } = render(chip(1234, false));
  const digits = formatNumber(1234);
  const status = screen.getByRole("status", { name: `${digits} types` });
  const slot = status.firstElementChild as HTMLElement;
  expect(slot.style.width).toBe(`${digits.length}ch`);
  rerender(chip(undefined, true));
  expect(screen.getByRole("status", { name: "Loading" })).toBe(status);
  expect(status.textContent).toBe("");
  expect(slot.style.width).toBe(`${digits.length}ch`);
  expect(slot.firstElementChild?.childElementCount).toBe(3);
  rerender(chip(1, false));
  expect(screen.getByRole("status", { name: "1 type" })).toBe(status);
  expect(status.textContent).toBe("1");
});

test("displays a zero result after the first load", () => {
  const { rerender } = render(chip(undefined, true));
  expect(screen.getByRole("status", { name: "Loading" })).toBeTruthy();
  rerender(chip(0, false));
  expect(screen.getByRole("status", { name: "0 types" }).textContent).toBe("0");
});
