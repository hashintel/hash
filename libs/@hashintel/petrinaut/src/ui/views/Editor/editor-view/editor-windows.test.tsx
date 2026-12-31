/** @vitest-environment jsdom */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { use } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { EditorContext } from "../../../../react/state/editor-context";
import {
  createWindowFrames,
  WindowFramesContext,
} from "../../shared/window-frames";
import { WindowBar, WindowFrame } from "../shared/window-frame";
import { EditorWindows } from "./editor-windows";
import { WindowsEditor } from "./editor-windows.test-helpers";

import type {
  OpenWindow,
  OpenWindowOf,
} from "../../../../react/state/open-windows";
import type { WindowKinds } from "./editor-windows/window-kind";

afterEach(cleanup);

const OpenButton = ({ experimentId }: { experimentId: string }) => {
  const { openWindow: open } = use(EditorContext);
  return (
    <button
      type="button"
      onClick={() => open({ kind: "experiment", experimentId })}
    >
      Open {experimentId}
    </button>
  );
};

/** A kind that shows the id of its experiment, and nothing for the one named `gone`. */
const TestExperimentWindow = ({
  window,
}: {
  window: OpenWindowOf<"experiment">;
}) =>
  window.experimentId === "gone" ? null : (
    <WindowFrame label={`Experiment ${window.experimentId}`}>
      <WindowBar title={`Experiment ${window.experimentId}`} />
    </WindowFrame>
  );

const kinds: WindowKinds = {
  experiment: {
    Component: TestExperimentWindow,
    size: { width: 400, height: 300 },
    minSize: { width: 200, height: 150 },
  },
  "experiment-card": {
    Component: () => null,
    size: { width: 400, height: 300 },
    minSize: { width: 200, height: 150 },
  },
  plugin: {
    Component: () => null,
    size: { width: 400, height: 300 },
    minSize: { width: 200, height: 150 },
  },
};

const experiment = (experimentId: string): OpenWindow => ({
  kind: "experiment",
  experimentId,
});

/** The live region, which says that a window opened. */
const announcer = () => document.querySelector("[aria-live='polite']");

const renderWindows = (initial: readonly OpenWindow[] = []) =>
  render(
    <WindowsEditor initial={initial}>
      <OpenButton experimentId="a" />
      <OpenButton experimentId="b" />
      <OpenButton experimentId="c" />
      <EditorWindows kinds={kinds} />
    </WindowsEditor>,
  );

/** The windows as they are mounted, each with its place in the stack. */
const slots = () =>
  [...document.querySelectorAll<HTMLElement>("[data-window-slot]")].map(
    (slot) => [slot.dataset.windowSlot, slot.style.zIndex],
  );

const open = (experimentId: string) =>
  fireEvent.click(screen.getByRole("button", { name: `Open ${experimentId}` }));

describe("EditorWindows", () => {
  test("is there with no window open, so a window mounts inside it", () => {
    renderWindows();
    const layer = document.querySelector("[data-editor-windows]");

    expect(layer).not.toBeNull();
    expect(layer?.childElementCount).toBe(0);

    open("a");

    expect(document.querySelector("[data-editor-windows]")).toBe(layer);
    expect(layer?.childElementCount).toBe(1);
  });

  test("draws each open window with the component of its kind", () => {
    renderWindows([experiment("a"), experiment("b")]);

    expect(screen.getByRole("dialog", { name: "Experiment a" })).toBeTruthy();
    expect(screen.getByRole("dialog", { name: "Experiment b" })).toBeTruthy();
  });

  test("stacks the windows in the order of the list, the last in front", () => {
    renderWindows([experiment("a"), experiment("b")]);

    expect(slots()).toEqual([
      ["experiment:a", "1"],
      ["experiment:b", "2"],
    ]);
  });

  test("a pressed window comes to the front and stays where it is mounted", () => {
    renderWindows([experiment("a"), experiment("b"), experiment("c")]);
    const first = screen.getByRole("dialog", { name: "Experiment a" });

    fireEvent.pointerDown(first);

    expect(slots()).toEqual([
      ["experiment:a", "3"],
      ["experiment:b", "1"],
      ["experiment:c", "2"],
    ]);
    expect(screen.getByRole("dialog", { name: "Experiment a" })).toBe(first);
  });

  test("opening a window that is open brings it to the front", () => {
    renderWindows([experiment("a"), experiment("b")]);

    open("a");

    expect(slots()).toEqual([
      ["experiment:a", "2"],
      ["experiment:b", "1"],
    ]);
  });

  test("a window that opens mounts after the others, whatever the stack", () => {
    renderWindows([experiment("a"), experiment("b")]);
    fireEvent.pointerDown(screen.getByRole("dialog", { name: "Experiment a" }));

    open("c");

    expect(slots()).toEqual([
      ["experiment:a", "2"],
      ["experiment:b", "1"],
      ["experiment:c", "3"],
    ]);
  });

  test("Close removes the window and leaves the others", () => {
    renderWindows([experiment("a"), experiment("b")]);
    const second = screen.getByRole("dialog", { name: "Experiment b" });

    fireEvent.click(
      screen
        .getByRole("dialog", { name: "Experiment a" })
        .querySelector("[aria-label='Close window']")!,
    );

    expect(screen.queryByRole("dialog", { name: "Experiment a" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Experiment b" })).toBe(second);
    expect(slots()).toEqual([["experiment:b", "1"]]);
  });

  test("says that a window opened where it takes no focus", () => {
    const OpenAsPlugin = () => {
      const { openWindow } = use(EditorContext);
      return (
        <button
          type="button"
          onClick={() => openWindow({ ...experiment("b"), openedBy: "a.chat" })}
        >
          Ask the plugin
        </button>
      );
    };
    render(
      <WindowsEditor>
        <OpenButton experimentId="a" />
        <OpenAsPlugin />
        <EditorWindows kinds={kinds} />
      </WindowsEditor>,
    );
    const region = announcer();
    expect(region?.textContent).toBe("");

    open("a");
    expect(region?.textContent).toBe("");

    fireEvent.click(screen.getByRole("button", { name: "Ask the plugin" }));
    expect(announcer()).toBe(region);
    expect(region?.textContent).toBe("Window opened: Experiment b");

    fireEvent.click(
      within(screen.getByRole("dialog", { name: "Experiment b" })).getByRole(
        "button",
        { name: "Close window" },
      ),
    );
    expect(region?.textContent).toBe("");
  });

  test("draws no frame for an entry whose kind shows nothing", () => {
    renderWindows([experiment("gone"), experiment("a")]);

    expect(screen.getAllByRole("dialog")).toHaveLength(1);
  });
});

describe("a window that closes where windows fly", () => {
  const animate = vi.fn(() => ({ cancel: () => {} }) as unknown as Animation);

  beforeEach(() => {
    vi.useFakeTimers();
    animate.mockClear();
    Element.prototype.animate = animate;
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    // @ts-expect-error jsdom has no `animate`; the test leaves none behind.
    delete Element.prototype.animate;
  });

  const frameOf = (key: string) =>
    document.querySelector<HTMLElement>(
      `[data-window-slot="${key}"] [data-window-frame]`,
    );

  test("flies out of the place marked for its key as it opens", () => {
    render(
      <WindowsEditor>
        <div data-testid="origin" data-window-origin="experiment:a" />
        <OpenButton experimentId="a" />
        <EditorWindows kinds={kinds} />
      </WindowsEditor>,
    );
    const origin = screen.getByTestId("origin");
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
      function box(this: Element) {
        return this === origin
          ? new DOMRect(10, 20, 100, 50)
          : new DOMRect(0, 0, 400, 300);
      },
    );

    fireEvent.click(screen.getByRole("button", { name: "Open a" }));

    expect(animate).toHaveBeenCalledTimes(1);
    const [keyframes] = animate.mock.calls[0] as unknown as [Keyframe[]];
    expect(keyframes[0]!.transform).toBe(
      "translate(10px, 20px) scale(0.25, 0.16666666666666666)",
    );
    expect(keyframes[1]!.transform).toBe("none");
  });

  test("is kept in front and out of reach for its way back, then removed", () => {
    render(
      <WindowsEditor initial={[experiment("a"), experiment("b")]}>
        <EditorWindows kinds={kinds} />
      </WindowsEditor>,
    );
    animate.mockClear();

    fireEvent.click(
      within(frameOf("experiment:a")!).getByRole("button", {
        name: "Close window",
      }),
    );

    const slot = document.querySelector<HTMLElement>(
      '[data-window-slot="experiment:a"]',
    )!;
    expect(slot.dataset.leaving).toBe("true");
    expect(slot.hasAttribute("inert")).toBe(true);
    expect(slot.style.zIndex).toBe("2");
    expect(animate).toHaveBeenCalledTimes(1);
    const [keyframes, options] = animate.mock.calls[0] as unknown as [
      Keyframe[],
      KeyframeAnimationOptions,
    ];
    expect(keyframes[0]!.transform).toBe("none");
    expect(keyframes[1]!.opacity).toBe(0);
    expect(options.fill).toBe("forwards");

    act(() => {
      vi.advanceTimersByTime(250);
    });

    expect(frameOf("experiment:a")).toBeNull();
    expect(frameOf("experiment:b")).not.toBeNull();
  });

  test("counts among the windows of the editor until it closes, not until it is gone", () => {
    const windows = createWindowFrames();
    const listener = vi.fn();
    windows.subscribe(listener);
    render(
      <WindowFramesContext value={windows}>
        <WindowsEditor initial={[experiment("a")]}>
          <EditorWindows kinds={kinds} />
        </WindowsEditor>
      </WindowFramesContext>,
    );
    const close = screen.getByRole("button", { name: "Close window" });
    expect(windows.contains(close)).toBe(true);
    expect(windows.boxes()).toHaveLength(1);
    expect(listener).toHaveBeenCalledTimes(1);

    fireEvent.click(close);
    expect(frameOf("experiment:a")).not.toBeNull();
    expect(windows.contains(close)).toBe(false);
    expect(windows.boxes()).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  test("is open again when it reopens on its way back", () => {
    render(
      <WindowsEditor initial={[experiment("a")]}>
        <OpenButton experimentId="a" />
        <EditorWindows kinds={kinds} />
      </WindowsEditor>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Close window" }));

    fireEvent.click(screen.getByRole("button", { name: "Open a" }));
    act(() => {
      vi.advanceTimersByTime(250);
    });

    const slot = document.querySelector<HTMLElement>(
      '[data-window-slot="experiment:a"]',
    )!;
    expect(slot.dataset.leaving).toBeUndefined();
    expect(slot.hasAttribute("inert")).toBe(false);
  });
});
