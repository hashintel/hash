/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { noop } from "../../util/noop";
import { Slider } from "./slider";
import { thumbSizes } from "./slider.recipe";

/**
 * jsdom has no layout, so every slider is given a track 100px long: on the
 * default 0 to 100 range, `xAt(value)` is the pointer position of a value.
 */
const thumbSize = thumbSizes.md;
const xAt = (value: number) => thumbSize / 2 + value;

const rectAt = (left: number, width: number): DOMRect => ({
  x: left,
  y: 0,
  left,
  top: 0,
  width,
  height: thumbSize,
  right: left + width,
  bottom: thumbSize,
  toJSON: () => ({}),
});

beforeEach(() => {
  vi.stubGlobal(
    "PointerEvent",
    class extends MouseEvent {
      pointerId: number;
      pointerType: string;
      constructor(type: string, init: PointerEventInit = {}) {
        super(type, init);
        this.pointerId = init.pointerId ?? 1;
        this.pointerType = init.pointerType ?? "mouse";
      }
    },
  );
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(
    function getBoundingClientRect(this: Element) {
      return this.getAttribute("role") === "slider"
        ? rectAt(Number(this.getAttribute("aria-valuenow")), thumbSize)
        : rectAt(0, 100 + thumbSize);
    },
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const pointer = { pointerId: 1, pointerType: "mouse" };

const getControl = () => {
  const control = document.querySelector('[data-part="control"]');
  if (!control) {
    throw new Error("The slider control should be rendered");
  }
  return control;
};
const press = (target: Element, value: number, pointerId = pointer.pointerId) =>
  fireEvent.pointerDown(target, {
    ...pointer,
    pointerId,
    button: 0,
    buttons: 1,
    clientX: xAt(value),
  });
const moveTo = (value: number, pointerId = pointer.pointerId) =>
  fireEvent.pointerMove(document, {
    ...pointer,
    pointerId,
    buttons: 1,
    clientX: xAt(value),
  });
const release = () => fireEvent.pointerUp(document, pointer);

const valueOf = (thumb: HTMLElement) =>
  Number(thumb.getAttribute("aria-valuenow"));

describe("Slider pointer interaction", () => {
  it("calls onChange once, on release, with the value a track press settles at", () => {
    const onChange = vi.fn<(value: number) => void>();
    render(<Slider aria-label="Volume" value={20} onChange={onChange} />);
    const thumb = screen.getByRole("slider", { name: "Volume" });

    press(getControl(), 60);
    moveTo(72);
    expect(valueOf(thumb)).toBe(72);
    expect(onChange).not.toHaveBeenCalled();

    release();
    expect(onChange).toHaveBeenCalledExactlyOnceWith(72);
    expect(valueOf(thumb)).toBe(20);
  });

  it("calls onDrag with each value a dragged thumb reaches", () => {
    const onChange = vi.fn<(value: number) => void>();
    const onDrag = vi.fn<(value: number) => void>();
    render(
      <Slider
        aria-label="Volume"
        value={20}
        onChange={onChange}
        onDrag={onDrag}
      />,
    );

    press(screen.getByRole("slider"), 20);
    moveTo(21);
    moveTo(22.4);
    moveTo(22.3);
    moveTo(25);
    expect(onDrag.mock.calls).toEqual([[21], [22], [25]]);
    expect(onChange).not.toHaveBeenCalled();

    release();
    expect(onChange).toHaveBeenCalledExactlyOnceWith(25);
    expect(onDrag).toHaveBeenCalledTimes(3);
  });

  it("moves the thumb to the value onDrag returns", () => {
    const onChange = vi.fn<(value: number) => void>();
    render(
      <Slider
        aria-label="Volume"
        value={20}
        onChange={onChange}
        onDrag={(next) => Math.min(next, 48)}
      />,
    );
    const thumb = screen.getByRole("slider");

    press(thumb, 20);
    moveTo(70);
    expect(valueOf(thumb)).toBe(48);

    release();
    expect(onChange).toHaveBeenCalledExactlyOnceWith(48);
  });

  it("does not call onChange when the thumb is released where it started", () => {
    const onChange = vi.fn<(value: number) => void>();
    const onDrag = vi.fn<(value: number) => void>();
    render(
      <Slider
        aria-label="Volume"
        value={20}
        onChange={onChange}
        onDrag={onDrag}
      />,
    );
    const thumb = screen.getByRole("slider");

    press(thumb, 20);
    release();
    press(thumb, 20);
    moveTo(30);
    moveTo(20);
    release();

    expect(onDrag.mock.calls).toEqual([[30], [20]]);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("follows only the pointer that started the drag", () => {
    const onDrag = vi.fn<(value: number) => void>();
    render(<Slider aria-label="Volume" value={20} onDrag={onDrag} />);

    press(screen.getByRole("slider"), 20);
    moveTo(60, 2);
    fireEvent.pointerUp(document, { ...pointer, pointerId: 2 });
    moveTo(30);

    expect(onDrag.mock.calls).toEqual([[30]]);
  });

  it("ignores another pointer pressed during a drag", () => {
    const onChange = vi.fn<(value: number) => void>();
    render(<Slider aria-label="Volume" value={20} onChange={onChange} />);
    const thumb = screen.getByRole("slider");

    press(thumb, 20);
    moveTo(40);
    press(getControl(), 80, 2);
    expect(valueOf(thumb)).toBe(40);

    moveTo(90, 2);
    moveTo(45);
    release();
    expect(onChange).toHaveBeenCalledExactlyOnceWith(45);
  });

  it("does not respond to a press while disabled", () => {
    const onDrag = vi.fn<(value: number) => void>();
    render(<Slider aria-label="Volume" value={20} onDrag={onDrag} disabled />);

    press(getControl(), 60);
    moveTo(70);
    release();

    expect(onDrag).not.toHaveBeenCalled();
  });
});

describe("Slider drag cut short", () => {
  const renderDragged = () => {
    const onChange = vi.fn<(value: number) => void>();
    const onDrag = vi.fn<(value: number) => void>();
    const slider = (disabled: boolean) => (
      <Slider
        aria-label="Volume"
        value={20}
        onChange={onChange}
        onDrag={onDrag}
        disabled={disabled}
      />
    );
    const view = render(slider(false));
    press(screen.getByRole("slider"), 20);
    moveTo(40);
    return { ...view, slider, onChange, onDrag };
  };

  it("settles at the value reached when the pointer is cancelled", () => {
    const { onChange, onDrag } = renderDragged();

    fireEvent.pointerCancel(document, pointer);
    moveTo(50);

    expect(onChange).toHaveBeenCalledExactlyOnceWith(40);
    expect(onDrag).toHaveBeenCalledTimes(1);
  });

  it("settles at the value reached when a context menu opens", () => {
    const { onChange } = renderDragged();

    fireEvent.contextMenu(document);

    expect(onChange).toHaveBeenCalledExactlyOnceWith(40);
  });

  it("settles at the value reached when disabled mid-drag", () => {
    const { rerender, slider, onChange, onDrag } = renderDragged();

    rerender(slider(true));
    expect(onChange).toHaveBeenCalledExactlyOnceWith(40);

    moveTo(50);
    release();
    rerender(slider(false));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onDrag).toHaveBeenCalledTimes(1);
  });

  it("settles at the value reached when unmounted mid-drag", () => {
    const { unmount, onChange } = renderDragged();

    unmount();

    expect(onChange).toHaveBeenCalledExactlyOnceWith(40);
  });
});

describe("Slider range", () => {
  const renderRange = (
    props: Partial<
      Pick<
        React.ComponentProps<typeof Slider>,
        "minDistance" | "thumbCollisionBehavior"
      >
    > = {},
  ) => {
    const onChange = vi.fn<(value: [number, number]) => void>();
    render(
      <Slider
        aria-label="Price"
        type="range"
        value={[20, 60]}
        onChange={onChange}
        {...props}
      />,
    );
    return {
      onChange,
      lower: screen.getByRole("slider", { name: "Minimum" }),
      upper: screen.getByRole("slider", { name: "Maximum" }),
    };
  };

  it("stops a dragged thumb at the other one", () => {
    const { onChange, lower } = renderRange();

    press(lower, 20);
    moveTo(80);
    release();

    expect(onChange).toHaveBeenCalledExactlyOnceWith([60, 60]);
  });

  it("stops a dragged thumb minDistance short of the other one", () => {
    const { onChange, upper } = renderRange({ minDistance: 10 });

    press(upper, 60);
    moveTo(5);
    release();

    expect(onChange).toHaveBeenCalledExactlyOnceWith([20, 30]);
  });

  it("pushes the other thumb along, keeping minDistance", () => {
    const { onChange, lower, upper } = renderRange({
      thumbCollisionBehavior: "push",
      minDistance: 10,
    });

    press(lower, 20);
    moveTo(80);
    expect([valueOf(lower), valueOf(upper)]).toEqual([80, 90]);
    moveTo(100);
    release();

    expect(onChange).toHaveBeenCalledExactlyOnceWith([90, 100]);
  });

  it("hands the drag over to the other thumb on a swap", () => {
    const { onChange, lower, upper } = renderRange({
      thumbCollisionBehavior: "swap",
    });

    press(lower, 20);
    expect(lower.hasAttribute("data-dragging")).toBe(true);
    moveTo(80);
    expect([valueOf(lower), valueOf(upper)]).toEqual([60, 80]);
    expect(upper.hasAttribute("data-dragging")).toBe(true);
    expect(upper.hasAttribute("data-handed-over")).toBe(true);
    expect(document.activeElement).toBe(upper);
    release();

    expect(onChange).toHaveBeenCalledExactlyOnceWith([60, 80]);
  });

  it("moves the nearer thumb on a track press", () => {
    const { onChange } = renderRange();

    press(getControl(), 55);
    release();

    expect(onChange).toHaveBeenCalledExactlyOnceWith([20, 55]);
  });

  it("reports how far each thumb can travel, in whole steps", () => {
    render(
      <Slider
        aria-label="Price"
        type="range"
        max={10}
        minDistance={1.5}
        value={[2, 6]}
        onChange={noop}
      />,
    );
    const lower = screen.getByRole("slider", { name: "Minimum" });
    const upper = screen.getByRole("slider", { name: "Maximum" });

    expect(lower.getAttribute("aria-valuemin")).toBe("0");
    expect(lower.getAttribute("aria-valuemax")).toBe("4");
    expect(upper.getAttribute("aria-valuemin")).toBe("4");
    expect(upper.getAttribute("aria-valuemax")).toBe("10");
  });
});

describe("Slider keyboard", () => {
  it("calls onDrag then onChange once per key press", () => {
    const calls: string[] = [];
    render(
      <Slider
        aria-label="Volume"
        value={20}
        onDrag={(value) => {
          calls.push(`drag ${value}`);
        }}
        onChange={(value) => {
          calls.push(`change ${value}`);
        }}
      />,
    );
    const thumb = screen.getByRole("slider");

    fireEvent.keyDown(thumb, { key: "ArrowRight" });
    fireEvent.keyDown(thumb, { key: "ArrowDown", shiftKey: true });
    fireEvent.keyDown(thumb, { key: "PageUp" });
    fireEvent.keyDown(thumb, { key: "Home" });
    fireEvent.keyDown(thumb, { key: "End" });

    expect(calls).toEqual([
      "drag 21",
      "change 21",
      "drag 10",
      "change 10",
      "drag 30",
      "change 30",
      "drag 0",
      "change 0",
      "drag 100",
      "change 100",
    ]);
  });

  it("commits the value onDrag returns for a key press", () => {
    const onChange = vi.fn<(value: number) => void>();
    render(
      <Slider
        aria-label="Volume"
        value={48}
        onChange={onChange}
        onDrag={(next) => Math.min(next, 48)}
      />,
    );
    const thumb = screen.getByRole("slider");

    fireEvent.keyDown(thumb, { key: "ArrowRight" });
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.keyDown(thumb, { key: "End" });
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.keyDown(thumb, { key: "ArrowLeft" });
    expect(onChange).toHaveBeenCalledExactlyOnceWith(47);
  });

  it("leaves the thumb where it is when onKeyDown prevents the default", () => {
    const onChange = vi.fn<(value: number) => void>();
    render(
      <Slider
        aria-label="Volume"
        value={20}
        onChange={onChange}
        onKeyDown={(event) => event.preventDefault()}
      />,
    );

    fireEvent.keyDown(screen.getByRole("slider"), { key: "ArrowRight" });

    expect(onChange).not.toHaveBeenCalled();
  });

  it("ignores key presses during a drag", () => {
    const onChange = vi.fn<(value: number) => void>();
    const onDrag = vi.fn<(value: number) => void>();
    render(
      <Slider
        aria-label="Volume"
        value={20}
        onChange={onChange}
        onDrag={onDrag}
      />,
    );
    const thumb = screen.getByRole("slider");

    press(thumb, 20);
    moveTo(40);
    fireEvent.keyDown(thumb, { key: "ArrowRight" });
    fireEvent.keyDown(thumb, { key: "End" });
    expect(onDrag.mock.calls).toEqual([[40]]);
    expect(onChange).not.toHaveBeenCalled();

    release();
    expect(onChange).toHaveBeenCalledExactlyOnceWith(40);
  });

  it("does not step from a value that is not a number", () => {
    const onChange = vi.fn<(value: number) => void>();
    render(<Slider aria-label="Volume" value={NaN} onChange={onChange} />);
    const thumb = screen.getByRole("slider");

    fireEvent.keyDown(thumb, { key: "ArrowRight" });
    fireEvent.keyDown(thumb, { key: "PageDown" });
    expect(onChange).not.toHaveBeenCalled();

    fireEvent.keyDown(thumb, { key: "Home" });
    expect(onChange).toHaveBeenCalledExactlyOnceWith(0);
  });
});
