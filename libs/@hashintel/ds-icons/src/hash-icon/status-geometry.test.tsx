import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { hashIconCatalog } from "../catalog";
import { HashIcon, hashIconPack } from "../hash-icon";
import { statusProgressSteps } from "../shared/status-progress";
import { getHashIconArtwork } from "../static";

describe("workflow status symbols", () => {
  it("distinguishes the backlog, to-do and next-up rings in both styles", () => {
    for (const variant of ["outline", "filled"] as const) {
      const backlog = getHashIconArtwork("statusBacklog", variant);
      const todo = getHashIconArtwork("statusProgress0", variant);
      const next = getHashIconArtwork("statusNextUp", variant);
      for (const ring of [backlog, todo, next]) {
        expect(ring).toMatch(/<circle [^>]+fill="none"/);
      }
      expect(backlog).toContain('stroke-dasharray="1 1"');
      expect(todo).not.toContain("stroke-dasharray");
      expect(next).not.toContain("stroke-dasharray");
      expect(next).toContain("* 1.6");
    }
  });

  it("shows each 5% step once with a distinct sector in both styles", () => {
    const steps = hashIconCatalog.filter(({ name }) =>
      name.startsWith("statusProgress"),
    );
    expect(steps.map(({ name }) => name)).toEqual(
      Array.from({ length: 21 }, (_, index) => `statusProgress${index * 5}`),
    );
    const drawings = new Set<string>();
    for (const { name, label, category } of steps) {
      expect(category).toBe("Status");
      expect(label).toContain(`${name.slice("statusProgress".length)}%`);
      const outline = getHashIconArtwork(name);
      expect(getHashIconArtwork(name, "filled")).toBe(outline);
      drawings.add(outline);
    }
    expect(drawings.size).toBe(21);
  });

  it("starts at noon, sweeps clockwise and closes the last sector", () => {
    expect(getHashIconArtwork("statusProgress0")).not.toContain("<path");
    for (const percent of statusProgressSteps) {
      const name = `statusProgress${percent}` as const;
      const icon = renderToStaticMarkup(<HashIcon name={name} motion="none" />);
      const artwork = getHashIconArtwork(name);
      for (const shape of artwork.match(/<(?:circle|path) [^>]+>/g) ?? []) {
        expect(icon).toContain(shape);
      }
      if (percent === 0 || percent === 100) continue;
      const arc = /M12 12V6\.5A5\.5 5\.5 0 ([01]) 1 ([\d.]+) ([\d.]+)Z/.exec(
        artwork,
      );
      expect(arc?.[1]).toBe(percent > 50 ? "1" : "0");
      const angle = Math.atan2(Number(arc?.[2]) - 12, 12 - Number(arc?.[3]));
      expect(((angle / (2 * Math.PI) + 1) % 1) * 100).toBeCloseTo(percent, 2);
    }
    expect(getHashIconArtwork("statusProgress100")).toContain(
      '<circle cx="12" cy="12" r="5.5">',
    );
  });

  it("reuses progress symbols for the named workflow stages", () => {
    expect(hashIconPack.statusTodo).toBe(hashIconPack.statusProgress0);
    expect(hashIconPack.statusInProgress).toBe(hashIconPack.statusProgress15);
    expect(hashIconPack.statusPaused).toBe(hashIconPack.statusProgress35);
    expect(hashIconPack.statusChangesRequested).toBe(
      hashIconPack.statusProgress50,
    );
    expect(hashIconPack.statusReadyForReview).toBe(
      hashIconPack.statusProgress65,
    );
    expect(hashIconPack.statusReadyToMerge).toBe(hashIconPack.statusProgress85);
  });

  it.each([
    ["statusBuilding", "circleEllipsis"],
    ["statusDone", "circleCheck"],
    ["statusCanceled", "circleClose"],
    ["statusDuplicate", "statusDuplicate"],
    ["statusTriage", "statusTriage"],
  ] as const)(
    "defaults %s to a filled symbol with a transparent mark",
    (status, name) => {
      const Icon = hashIconPack[status];
      const markup = renderToStaticMarkup(<Icon aria-label={status} />);
      expect(markup).toContain(`data-icon="${name}"`);
      expect(markup).toContain("<mask");
      expect(markup).toContain('role="img"');
    },
  );
});
