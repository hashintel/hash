/** @vitest-environment jsdom */
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { HashIcon } from "../hash-icon";
import { StaticHashIcon } from "../static";

import type { HashIconName, HashIconVariant } from "../hash-icon";

describe.each([
  { renderer: "main", Icon: HashIcon },
  { renderer: "static", Icon: StaticHashIcon },
])("composite symbols in the $renderer renderer", ({ Icon }) => {
  const draw = (name: HashIconName, variant: HashIconVariant, weight: number) =>
    new DOMParser().parseFromString(
      renderToStaticMarkup(
        <Icon name={name} size={32} weight={weight} variant={variant} />,
      ),
      "image/svg+xml",
    );

  it.each(["outline", "filled"] as const)(
    "keeps a one-unit gap around the %s map pin",
    (variant) => {
      const svg = draw("mapPin", variant, 700);
      const map = svg.querySelector("path[mask]");
      const pin = svg.querySelector('path[fill="black"]');
      expect(pin).not.toBeNull();
      expect(map?.getAttribute("mask")).toBe(
        `url(#${pin?.closest("mask")?.id})`,
      );
      expect(pin?.getAttribute("stroke-width")).toBe(
        "calc(var(--hash-icon-stroke-width, 1.75) + 2)",
      );
      const visiblePin = svg.querySelector("path:not([mask], [fill])");
      expect(visiblePin?.getAttribute("d")).toBe(pin?.getAttribute("d"));
    },
  );

  it.each(["boxLocation", "entityEdit", "entityPlus"] as const)(
    "keeps the top of the compact box in %s free of a tape seam",
    (name) => {
      for (const variant of ["outline", "filled"] as const) {
        const svg = draw(name, variant, 700);
        const folds = svg.querySelector('path[d$="v7"]');
        expect(folds?.getAttribute("d")?.match(/m/gi)).toHaveLength(2);
        expect(Boolean(folds?.closest("mask"))).toBe(variant === "filled");
      }
    },
  );

  it.each(["userLock", "hospitalUser"] as const)(
    "aligns the open user stroke with the bottom of the %s badge",
    (name) => {
      for (const variant of ["outline", "filled"] as const) {
        const svg = draw(name, variant, 600);
        const user = svg.querySelector("path");
        const badge = svg.querySelector("rect[rx]");
        const baseline =
          Number(badge?.getAttribute("y")) +
          Number(badge?.getAttribute("height"));
        expect(user?.getAttribute("d")).toMatch(`M2 ${baseline}v`);
        expect(
          user?.closest("[stroke-linecap]")?.getAttribute("stroke-linecap"),
        ).toBe("square");
      }
    },
  );
});
