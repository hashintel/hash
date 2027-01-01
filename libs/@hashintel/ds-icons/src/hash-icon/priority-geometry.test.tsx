/** @vitest-environment jsdom */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { HashIcon, hashIconPack } from "../hash-icon";
import { StaticHashIcon } from "../static";

import type { ReactElement } from "react";

const renderSvg = (icon: ReactElement) =>
  new DOMParser().parseFromString(renderToStaticMarkup(icon), "image/svg+xml");

describe("priority icons", () => {
  it.each([
    ["priorityLow", [1, 0.4, 0.4]],
    ["priorityMedium", [1, 1, 0.4]],
    ["priorityHigh", [1, 1, 1]],
  ] as const)(
    "shows the active bars from left to right for %s",
    (name, levels) => {
      for (const Icon of [HashIcon, StaticHashIcon]) {
        for (const variant of ["outline", "filled"] as const) {
          const svg = renderSvg(<Icon name={name} variant={variant} />);
          const bars = [...svg.querySelectorAll("rect")];
          expect(
            bars.map((bar) => Number(bar.getAttribute("opacity"))),
          ).toEqual(levels);
        }
      }
    },
  );

  it("uses three dashes for an item without a priority", () => {
    const svg = renderSvg(<hashIconPack.priorityNone />);
    const path = svg.querySelector("path")?.getAttribute("d");
    expect(path?.match(/h[\d.]+/gi)).toHaveLength(3);
  });

  it("defaults to a filled square with a transparent exclamation mark for urgent items", () => {
    const Urgent = hashIconPack.priorityUrgent;
    const mask = renderSvg(<Urgent />).querySelector("mask");
    expect(mask?.querySelector("path")).toBeTruthy();
    expect(mask?.querySelector("circle")).toBeTruthy();
    expect(
      renderSvg(<Urgent variant="outline" />).querySelector("mask"),
    ).toBeNull();
  });
});
