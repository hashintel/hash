/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { type ComponentProps } from "react";
import { createPortal } from "react-dom";
import { afterEach, describe, expect, test, vi } from "vitest";

import { createPanelPresence } from "../../../../react/state/panel-presence";
import { PanelPresenceContext } from "../../../../react/state/panel-presence-context";
import { defaultPanelSizes } from "../../../../react/state/panel-sizes";
import { nextFrame } from "../../../shared/readings.test-helpers";
import { WindowBar, WindowFrame } from "./window-frame";
import { useWindowBarProps } from "./window-frame/window-bar";
import { type WindowHost, WindowHostContext } from "./window-frame/window-host";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const makeHost = (overrides: Partial<WindowHost> = {}): WindowHost => ({
  size: { width: 400, height: 300 },
  minSize: { width: 200, height: 150 },
  openingStep: 0,
  windowKey: "experiment:reorder",
  takesFocus: true,
  announcer: null,
  leaving: false,
  close: vi.fn(),
  bringToFront: vi.fn(),
  ...overrides,
});

/** A window in a row of 1000 by 800, where the browser would lay it out. */
const renderWindow = (
  content: React.ReactNode,
  host: WindowHost = makeHost(),
  sizes: Pick<ComponentProps<typeof WindowFrame>, "size" | "minSize"> = {},
) => {
  render(
    <div data-testid="row">
      <WindowHostContext value={host}>
        <WindowFrame label="Reorder sweep" {...sizes}>
          {content}
        </WindowFrame>
      </WindowHostContext>
    </div>,
  );
  const frame = screen.getByRole("dialog", { name: "Reorder sweep" });
  vi.spyOn(screen.getByTestId("row"), "getBoundingClientRect").mockReturnValue(
    new DOMRect(0, 0, 1000, 800),
  );
  // 24 from the top and the right edge, as it opens.
  vi.spyOn(frame, "getBoundingClientRect").mockReturnValue(
    new DOMRect(576, 24, 400, 300),
  );
  return { frame, host };
};

const pointer = (
  type: "pointerdown" | "pointermove" | "pointerup",
  target: Element,
  { clientX = 0, clientY = 0 } = {},
) => {
  const event = new MouseEvent(type, {
    bubbles: true,
    button: 0,
    clientX,
    clientY,
  });
  Object.defineProperty(event, "pointerId", { value: 1 });
  fireEvent(target, event);
};

/** The element with the bar's props, ready to take a pointer in jsdom. */
const barOf = (frame: HTMLElement) => {
  const bar = frame.querySelector<HTMLElement>("[data-window-bar]");
  if (bar === null) {
    throw new Error("The window has no title bar");
  }
  Object.defineProperty(bar, "setPointerCapture", { value: vi.fn() });
  Object.defineProperty(bar, "releasePointerCapture", { value: vi.fn() });
  return bar;
};

const rightOf = (frame: HTMLElement) =>
  frame.style.getPropertyValue("--floating-panel-right");
const topOf = (frame: HTMLElement) =>
  frame.style.getPropertyValue("--floating-panel-top");

/** Content with a header of its own, which it makes the window's title bar. */
const OwnHeader = () => (
  <header {...useWindowBarProps()}>
    <span>Reorder sweep</span>
    <button type="button">Open in Simulate</button>
  </header>
);

describe("WindowFrame", () => {
  test("opens at the size and the place its host gives", async () => {
    const { frame } = renderWindow(<WindowBar title="Orders late" />);
    await nextFrame();

    expect(frame.style.getPropertyValue("--floating-panel-width")).toBe(
      "400px",
    );
    expect(frame.style.getPropertyValue("--floating-panel-height")).toBe(
      "300px",
    );
    expect(rightOf(frame)).toBe("24px");
    expect(topOf(frame)).toBe("24px");
  });

  test("opens as many steps from the first place as its host says", async () => {
    const { frame } = renderWindow(
      <WindowBar title="Orders late" />,
      makeHost({ openingStep: 2 }),
    );
    await nextFrame();

    expect(rightOf(frame)).toBe("80px");
    expect(topOf(frame)).toBe("80px");
  });

  test("opens beside the docked assistant, not over it", async () => {
    render(
      <PanelPresenceContext
        value={createPanelPresence({
          open: {
            leftSidebar: false,
            propertiesPanel: false,
            bottomPanel: false,
            aiAssistant: true,
          },
          isAssistantDocked: true,
        })}
      >
        <WindowHostContext value={makeHost()}>
          <WindowFrame label="Reorder sweep">The chart</WindowFrame>
        </WindowHostContext>
      </PanelPresenceContext>,
    );
    await nextFrame();

    expect(rightOf(screen.getByRole("dialog"))).toBe(
      `${defaultPanelSizes.aiAssistantWidth + 24}px`,
    );
  });

  test("takes the focus when it opens", () => {
    const { frame } = renderWindow(<WindowBar title="Orders late" />);

    expect(document.activeElement).toBe(frame);
  });

  test("leaves the focus where it is when its host says so", () => {
    renderWindow(
      <WindowBar title="Orders late" />,
      makeHost({ takesFocus: false }),
    );

    expect(document.activeElement).toBe(document.body);
  });

  test("has no transform, which would hold the fixed elements inside it", () => {
    const { frame } = renderWindow(<WindowBar title="Orders late" />);

    expect(frame.style.transform).toBe("");
  });

  test("moves by a drag of its title bar", async () => {
    const { frame } = renderWindow(<WindowBar title="Orders late" />);
    const bar = barOf(frame);

    pointer("pointerdown", bar, { clientX: 700, clientY: 40 });
    pointer("pointermove", bar, { clientX: 600, clientY: 90 });
    await nextFrame();

    expect(rightOf(frame)).toBe("124px");
    expect(topOf(frame)).toBe("74px");

    // After the pointer is up, a move of the pointer moves nothing.
    pointer("pointerup", bar, { clientX: 600, clientY: 90 });
    pointer("pointermove", bar, { clientX: 300, clientY: 300 });
    await nextFrame();

    expect(rightOf(frame)).toBe("124px");
  });

  test("moves by a drag of the content's own header", async () => {
    const { frame } = renderWindow(<OwnHeader />);
    const bar = barOf(frame);

    pointer("pointerdown", screen.getByText("Reorder sweep"), {
      clientX: 700,
      clientY: 40,
    });
    pointer("pointermove", bar, { clientX: 650, clientY: 40 });
    await nextFrame();

    expect(rightOf(frame)).toBe("74px");
  });

  test("a press in a menu that the title bar opens moves nothing", async () => {
    const { frame } = renderWindow(
      <WindowBar
        title="Orders late"
        actions={createPortal(<span>Aggregate</span>, document.body)}
      />,
    );

    pointer("pointerdown", screen.getByText("Aggregate"), {
      clientX: 700,
      clientY: 40,
    });
    pointer("pointermove", barOf(frame), { clientX: 600, clientY: 90 });
    await nextFrame();

    expect(rightOf(frame)).toBe("24px");
    expect(topOf(frame)).toBe("24px");
  });

  test("a press on a control of the title bar moves nothing", async () => {
    const { frame } = renderWindow(<OwnHeader />);
    const bar = barOf(frame);

    pointer(
      "pointerdown",
      screen.getByRole("button", { name: "Open in Simulate" }),
      { clientX: 700, clientY: 40 },
    );
    pointer("pointermove", bar, { clientX: 600, clientY: 90 });
    await nextFrame();

    expect(rightOf(frame)).toBe("24px");
    expect(topOf(frame)).toBe("24px");
  });

  test("moves by the arrow keys on its Move handle", async () => {
    const { frame } = renderWindow(<WindowBar title="Orders late" />);
    const handle = screen.getByRole("button", { name: "Move Reorder sweep" });

    fireEvent.keyDown(handle, { key: "ArrowLeft" });
    await nextFrame();
    expect(rightOf(frame)).toBe("34px");

    // With Shift, a larger step.
    fireEvent.keyDown(handle, { key: "ArrowDown", shiftKey: true });
    await nextFrame();
    expect(topOf(frame)).toBe("64px");
  });

  test("takes the focus when an edge is pressed, and leaves it to a popover it opened", () => {
    const { frame } = renderWindow(
      <WindowBar
        title="Orders late"
        actions={createPortal(
          <button type="button">Aggregate</button>,
          document.body,
        )}
      />,
    );
    const edge = screen.getByRole("button", {
      name: "Resize Reorder sweep from left",
    });
    Object.defineProperty(edge, "setPointerCapture", { value: vi.fn() });
    const option = screen.getByRole("button", { name: "Aggregate" });
    option.focus();

    pointer("pointerdown", option);
    expect(document.activeElement).toBe(option);

    pointer("pointerdown", edge);
    expect(document.activeElement).toBe(frame);
  });

  test("resizes by its edges, down to its smallest size", async () => {
    const { frame } = renderWindow(<WindowBar title="Orders late" />);
    const edge = screen.getByRole("button", {
      name: "Resize Reorder sweep from left",
    });
    Object.defineProperty(edge, "setPointerCapture", { value: vi.fn() });

    pointer("pointerdown", edge, { clientX: 576, clientY: 100 });
    pointer("pointermove", edge, { clientX: 676, clientY: 100 });
    await nextFrame();
    expect(frame.style.getPropertyValue("--floating-panel-width")).toBe(
      "300px",
    );

    pointer("pointermove", edge, { clientX: 976, clientY: 100 });
    await nextFrame();
    expect(frame.style.getPropertyValue("--floating-panel-width")).toBe(
      "200px",
    );
  });

  test("opens at the sizes its content gives, in place of its host's", async () => {
    const { frame } = renderWindow(
      <WindowBar title="Orders late" />,
      makeHost(),
      {
        size: { width: 500, height: 320 },
        minSize: { width: 350, height: 250 },
      },
    );
    await nextFrame();
    expect(frame.style.getPropertyValue("--floating-panel-width")).toBe(
      "500px",
    );
    expect(frame.style.getPropertyValue("--floating-panel-height")).toBe(
      "320px",
    );

    const corner = screen.getByRole("button", {
      name: "Resize Reorder sweep from bottom-left",
    });
    Object.defineProperty(corner, "setPointerCapture", { value: vi.fn() });
    pointer("pointerdown", corner, { clientX: 576, clientY: 324 });
    pointer("pointermove", corner, { clientX: 976, clientY: 24 });
    await nextFrame();

    expect(frame.style.getPropertyValue("--floating-panel-width")).toBe(
      "350px",
    );
    expect(frame.style.getPropertyValue("--floating-panel-height")).toBe(
      "250px",
    );
  });

  test("comes to the front when it is pressed or takes the focus", () => {
    const { frame, host } = renderWindow(
      <WindowBar
        title="Orders late"
        actions={<button type="button">View</button>}
      />,
      makeHost(),
    );
    barOf(frame);
    const bringToFront = vi.mocked(host.bringToFront);
    bringToFront.mockClear();

    pointer("pointerdown", screen.getByText("Orders late"));
    expect(bringToFront).toHaveBeenCalledTimes(1);

    screen.getByRole("button", { name: "View" }).focus();
    expect(bringToFront).toHaveBeenCalledTimes(2);
  });
});

describe("WindowBar", () => {
  test("shows the title, the line under it and the content's controls before Close", () => {
    const { frame, host } = renderWindow(
      <WindowBar
        title="Orders late"
        subtitle="Reorder sweep · Mean"
        actions={<button type="button">View</button>}
      />,
    );

    expect(frame.textContent).toContain("Orders late");
    expect(frame.textContent).toContain("Reorder sweep · Mean");
    const bar = barOf(frame);
    expect(
      [...bar.querySelectorAll("button")].map(
        (button) => button.getAttribute("aria-label") ?? button.textContent,
      ),
    ).toEqual(["View", "Close window"]);

    fireEvent.click(screen.getByRole("button", { name: "Close window" }));
    expect(host.close).toHaveBeenCalledTimes(1);
  });
});
