import { describe, expect, test } from "vitest";

import { countOf, editedLabel, editedOn, sizeLabel, titleOf } from "./wording";

/** Noon, so a day's distance holds in every time zone the tests run in. */
const noon = (day: string) => new Date(`${day}T12:00:00`).toISOString();
const now = new Date("2026-12-28T12:00:00").getTime();

describe("countOf", () => {
  test("takes the plural for every count but one", () => {
    expect(countOf(0, "net")).toBe("0 nets");
    expect(countOf(1, "net")).toBe("1 net");
    expect(countOf(12, "net")).toBe("12 nets");
  });
});

describe("editedLabel", () => {
  test.each([
    ["2026-12-28", "Edited today"],
    ["2026-12-27", "Edited yesterday"],
    ["2026-12-25", "Edited 3 days ago"],
    ["2026-12-15", "Edited 13 days ago"],
    ["2026-12-14", "Edited 2 weeks ago"],
    ["2026-11-05", "Edited 7 weeks ago"],
    ["2026-03-12", "Edited 12 Mar 2026"],
  ])("a net edited on %s reads %s", (day, label) => {
    expect(editedLabel(noon(day), now)).toBe(label);
  });

  test("a time ahead of the clock reads as today", () => {
    expect(editedLabel(noon("2026-12-30"), now)).toBe("Edited today");
  });

  test("a time that cannot be read gives no label", () => {
    expect(editedLabel("not a time", now)).toBeNull();
    expect(editedOn("not a time")).toBeNull();
  });
});

describe("sizeLabel", () => {
  test("counts the places and transitions of the net", () => {
    const place = {
      id: "p",
      name: "P",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    };
    expect(
      sizeLabel({
        places: [place],
        transitions: [],
        types: [],
        parameters: [],
        differentialEquations: [],
      }),
    ).toBe("1 place · 0 transitions");
  });
});

describe("titleOf", () => {
  test("names a net that was saved without a title", () => {
    expect(titleOf({ title: "  " })).toBe("Untitled net");
    expect(titleOf({ title: "Bakery" })).toBe("Bakery");
  });
});
