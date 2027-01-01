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

  it.each(["outline", "filled"] as const)(
    "keeps the %s orbit clear of the planet and satellite as it rotates",
    (variant) => {
      const svg = draw("orbit", variant, 700);
      const planet = svg.querySelector("circle[mask]");
      const satellite = svg.querySelector("circle:not([fill], [mask])");
      const crossing = svg.querySelector('mask path[stroke="black"]');
      const clearance = svg.querySelector("mask circle");
      const trail = svg.querySelector("path[mask]");
      expect(planet?.closest("[fill]")?.getAttribute("fill")).toBe(
        "currentColor",
      );
      expect(planet?.getAttribute("mask")).toBe(
        `url(#${crossing?.closest("mask")?.id})`,
      );
      expect(crossing?.getAttribute("stroke-width")).toBe("2");
      expect(trail?.getAttribute("mask")).toBe(
        `url(#${clearance?.closest("mask")?.id})`,
      );
      for (const axis of ["cx", "cy"]) {
        expect(clearance?.getAttribute(axis)).toBe(
          satellite?.getAttribute(axis),
        );
      }
      const radius = Number(satellite?.getAttribute("r"));
      expect(Number(clearance?.getAttribute("r")) - radius).toBeCloseTo(1);
      const orbitRadius = Math.hypot(
        Number(satellite?.getAttribute("cx")) - 12,
        Number(satellite?.getAttribute("cy")) - 12,
      );
      expect(orbitRadius + radius).toBeLessThanOrEqual(12);
      const light = draw("orbit", variant, 100);
      expect(trail?.getAttribute("d")).not.toBe(
        light.querySelector("path[mask]")?.getAttribute("d"),
      );
    },
  );

  it.each([
    ["solarSystem", 3],
    ["gauge", 1],
    ["radar", 1],
  ] as const)(
    "keeps the solid dots in %s independent of the stroke weight",
    (name, count) => {
      for (const variant of ["outline", "filled"] as const) {
        const svg = draw(name, variant, 700);
        const dots = svg.querySelectorAll(
          'circle[fill="currentColor"][stroke="none"]',
        );
        expect(dots).toHaveLength(count);
        for (const path of svg.querySelectorAll("path")) {
          expect(path.closest("[fill]")?.getAttribute("fill")).toBe("none");
        }
      }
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
