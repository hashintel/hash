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
    "keeps the %s orbit open and the satellite in view as it rotates",
    (variant) => {
      const svg = draw("orbit", variant, 700);
      const body = svg.querySelector('circle[cx="12"]');
      const satellite = svg.querySelector('circle[stroke="none"]');
      const track = svg.querySelector("path");
      expect(body?.closest("[fill]")?.getAttribute("fill")).toBe(
        variant === "filled" ? "currentColor" : "none",
      );
      expect(satellite?.getAttribute("fill")).toBe("currentColor");
      const orbitRadius = Math.hypot(
        Number(satellite?.getAttribute("cx")) - 12,
        Number(satellite?.getAttribute("cy")) - 12,
      );
      expect(
        orbitRadius + Number(satellite?.getAttribute("r")),
      ).toBeLessThanOrEqual(12);
      expect(track?.closest("[fill]")?.getAttribute("fill")).toBe("none");
      expect(track?.getAttribute("d")).toMatch(/^M[^Z]+A[^Z]+$/i);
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
