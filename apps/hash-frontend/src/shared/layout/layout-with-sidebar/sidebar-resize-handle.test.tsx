// @vitest-environment jsdom
import { ThemeProvider } from "@mui/material";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import { afterEach, expect, test, vi } from "vitest";

import { theme } from "@hashintel/design-system/theme";

import { useSidebarContext } from "./sidebar-context";
import { SidebarContextProvider } from "./sidebar-context-provider";
import { SidebarResizeHandle } from "./sidebar-resize-handle";

const renderHandle = () => {
  render(
    <ThemeProvider theme={theme}>
      <SidebarContextProvider>
        <SidebarResizeHandle />
      </SidebarContextProvider>
    </ThemeProvider>,
  );
  const handle = screen.getByRole("separator", { name: "Resize sidebar" });
  // jsdom lacks PointerEvent and pointer capture.
  vi.stubGlobal(
    "PointerEvent",
    class extends MouseEvent {
      readonly pointerId: number;

      constructor(type: string, init: PointerEventInit) {
        super(type, init);
        this.pointerId = init.pointerId ?? 0;
      }
    },
  );
  handle.setPointerCapture = vi.fn();
  return handle;
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.removeItem("hash-sidebar");
});

test("remembers the last released width through a drag to collapse and a reload", () => {
  const handle = renderHandle();
  expect(handle.getAttribute("aria-valuenow")).toBe("260");
  fireEvent.pointerDown(handle, { pointerId: 1, clientX: 258, button: 0 });
  fireEvent.pointerMove(handle, { pointerId: 1, clientX: 208 });
  expect(handle.getAttribute("aria-valuenow")).toBe("210");
  fireEvent.pointerUp(handle, { pointerId: 1, clientX: 208 });
  fireEvent.pointerDown(handle, { pointerId: 2, clientX: 210, button: 0 });
  fireEvent.pointerMove(handle, { pointerId: 2, clientX: 150 });
  expect(handle.getAttribute("aria-valuetext")).toBe("Collapsed");
  fireEvent.pointerUp(handle, { pointerId: 2, clientX: 150 });
  cleanup();
  const restored = renderHandle();
  expect(restored.getAttribute("aria-valuenow")).toBe("42");
  fireEvent.keyDown(restored, { key: "Enter" });
  expect(restored.getAttribute("aria-valuenow")).toBe("210");
});

test("cancels an interrupted resize and lets the user drag the rail back out", () => {
  const handle = renderHandle();
  fireEvent.keyDown(handle, { key: "Home" });
  fireEvent.pointerDown(handle, { pointerId: 1, clientX: 42, button: 0 });
  fireEvent.pointerMove(handle, { pointerId: 1, clientX: 200 });
  expect(handle.getAttribute("aria-valuenow")).toBe("200");
  fireEvent.pointerCancel(handle, { pointerId: 1 });
  expect(handle.getAttribute("aria-valuetext")).toBe("Collapsed");
  fireEvent.pointerDown(handle, { pointerId: 2, clientX: 42, button: 0 });
  fireEvent.pointerUp(handle, { pointerId: 2, clientX: 193 });
  expect(handle.getAttribute("aria-valuenow")).toBe("193");
});

test("bounds keyboard resizing and supports resetting the width", () => {
  const handle = renderHandle();
  fireEvent.keyDown(handle, { key: "ArrowRight" });
  expect(handle.getAttribute("aria-valuenow")).toBe("260");
  fireEvent.keyDown(handle, { key: "ArrowLeft" });
  expect(handle.getAttribute("aria-valuenow")).toBe("250");
  fireEvent.doubleClick(handle);
  expect(handle.getAttribute("aria-valuenow")).toBe("260");
});

test("the flow editor's temporary collapse leaves the saved preference intact", () => {
  const { result, unmount } = renderHook(useSidebarContext, {
    wrapper: SidebarContextProvider,
  });
  act(() => result.current.resizeSidebar(202));
  act(() => result.current.setTemporaryOpen(false));
  expect(result.current.sidebarOpen).toBe(false);
  unmount();
  const restored = renderHook(useSidebarContext, {
    wrapper: SidebarContextProvider,
  });
  expect(restored.result.current.sidebarOpen).toBe(true);
  expect(restored.result.current.sidebarWidth).toBe(202);
});
