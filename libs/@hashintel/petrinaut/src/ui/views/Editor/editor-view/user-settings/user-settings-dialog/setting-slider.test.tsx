/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { SettingSlider } from "./setting-slider";

afterEach(cleanup);

describe("SettingSlider", () => {
  it("writes its value as text, beside the slider and for a screen reader", () => {
    render(
      <SettingSlider
        aria-label="Lean"
        value={0.5}
        min={0}
        max={1}
        step={0.05}
        format={(value) => `${value * 100}%`}
        onChange={() => {}}
      />,
    );

    const slider = screen.getByRole("slider", { name: "Lean" });
    expect(slider.getAttribute("aria-valuetext")).toBe("50%");
    expect(screen.getByText("50%")).toBeTruthy();
  });

  it("reports the number the thumb moves to", () => {
    const onChange = vi.fn();
    render(
      <SettingSlider
        aria-label="Spacing"
        value={16}
        min={8}
        max={40}
        step={1}
        format={String}
        onChange={onChange}
      />,
    );

    fireEvent.change(screen.getByRole("slider"), { target: { value: "24" } });
    expect(onChange).toHaveBeenCalledExactlyOnceWith(24);
  });
});
