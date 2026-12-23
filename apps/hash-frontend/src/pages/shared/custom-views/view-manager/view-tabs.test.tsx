// @vitest-environment jsdom
import { Tab, ThemeProvider } from "@mui/material";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { theme } from "@hashintel/design-system/theme";

import { OpenViewTab, ViewTabs } from "./view-tabs";

vi.mock("../../../../components/hooks/use-font-loaded-callback", () => ({
  useFontLoadedCallback: () => {},
}));

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

it("removes the scroll arrows when closing other tabs leaves the active view in reach", () => {
  const observers = new Set<() => void>();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private callback: () => void) {}

      observe() {
        observers.add(this.callback);
      }

      unobserve() {}
      disconnect() {
        observers.delete(this.callback);
      }
    },
  );
  const close = vi.fn();
  const tabs = (multiple: boolean) => (
    <ThemeProvider theme={theme}>
      <ViewTabs value="facts">
        <Tab label="Definition" value="definition" />
        <Tab label="History" value="history" />
        {multiple && <Tab label="Airport operations" value="operations" />}
        <OpenViewTab
          name="Site facts"
          value="facts"
          onClose={close}
          onMove={vi.fn()}
        />
      </ViewTabs>
    </ThemeProvider>
  );
  const { rerender } = render(tabs(true));
  const list = screen.getByRole("tablist").closest(".MuiTabs-root")!;
  const strip = list.parentElement!;
  strip.scrollLeft = 0;
  let width = 430;
  const viewport = 256;
  Object.defineProperties(strip, {
    clientWidth: { value: viewport },
    // The moving selection underline still reaches the old right edge.
    scrollWidth: { value: width },
  });
  vi.spyOn(strip, "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, viewport, 40),
  );
  vi.spyOn(list, "getBoundingClientRect").mockImplementation(
    () => new DOMRect(-strip.scrollLeft, 0, width, 40),
  );
  const resize = () =>
    act(() => {
      for (const notify of observers) {
        notify();
      }
    });
  resize();
  expect(screen.getByLabelText("Scroll tabs right")).toBeTruthy();
  strip.scrollLeft = width - viewport;
  fireEvent.scroll(strip);
  expect(screen.getByLabelText("Scroll tabs left")).toBeTruthy();
  expect(screen.queryByLabelText("Scroll tabs right")).toBeNull();
  strip.scrollLeft = 0;
  width = viewport;
  rerender(tabs(false));
  resize();
  expect(screen.queryByLabelText(/Scroll tabs/)).toBeNull();
  fireEvent.click(screen.getByLabelText("Close Site facts tab"));
  expect(close).toHaveBeenCalledOnce();
});
