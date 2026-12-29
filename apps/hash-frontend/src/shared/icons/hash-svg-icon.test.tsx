/** @vitest-environment jsdom */
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

import {
  EyeSolidIcon,
  GraphIcon,
  HashSvgIcon,
  ImageSolidIcon,
  SpreadsheetFileSolidIcon,
  StarRegularIcon,
  StarSolidIcon,
} from "@hashintel/design-system";

import { HouseSolidIcon } from "./house-solid-icon";
import { LockSolidIcon } from "./lock-solid-icon";

afterEach(cleanup);

it("paints the graph mask even under a root fill override", () => {
  const { container, rerender } = render(<GraphIcon />);
  const ink = () =>
    container.querySelector<SVGRectElement>("svg > rect[mask]")?.style.fill;
  expect(ink()).toBe("currentColor");
  rerender(
    <HashSvgIcon icon="star" ink="url(#gradient)" sx={{ fill: "none" }} />,
  );
  expect(ink()).toBe("url(#gradient)");
});

it("renders distinct favorite states and filled artwork for solid wrappers", () => {
  const { container, rerender } = render(<StarRegularIcon />);
  const fill = () =>
    container.querySelector("mask > g > g")?.getAttribute("fill");
  expect(fill()).toBe("none");
  for (const SolidIcon of [
    StarSolidIcon,
    EyeSolidIcon,
    ImageSolidIcon,
    SpreadsheetFileSolidIcon,
    HouseSolidIcon,
    LockSolidIcon,
  ]) {
    rerender(<SolidIcon />);
    expect(fill()).toBe("currentColor");
  }
});
