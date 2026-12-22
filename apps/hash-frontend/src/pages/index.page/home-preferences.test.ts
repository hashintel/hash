import { describe, expect, it } from "vitest";

import {
  defaultHomeSections,
  mergeUserPreferences,
} from "../../shared/use-user-preferences";
import { getHomeLayout, moveHomeTile } from "./home-layout";

describe("personal home sections", () => {
  it("keeps the web summary opt-in for new and existing users", () => {
    expect(defaultHomeSections).toEqual({
      inbox: true,
      flows: true,
      environments: true,
      webs: false,
    });
    const preferences = mergeUserPreferences(undefined, {
      homeSections: { flows: false },
    });
    expect(preferences.homeSections).toEqual({
      ...defaultHomeSections,
      flows: false,
    });
  });

  it("preserves saved home sections when updating sidebar preferences and vice versa", () => {
    const previous = mergeUserPreferences(undefined, {
      homeSections: { webs: true },
    });
    const sidebar = mergeUserPreferences(previous, {
      sidebarSections: { entities: { expanded: true } },
    });
    expect(sidebar.homeSections?.webs).toBe(true);
    const current = mergeUserPreferences(sidebar, {
      homeSections: { inbox: false },
    });
    expect(current.homeSections).toEqual({
      ...defaultHomeSections,
      webs: true,
      inbox: false,
    });
    expect(current.sidebarSections.entities.expanded).toBe(true);
  });
});

describe("homepage tile positions", () => {
  const original = getHomeLayout(["inbox", "flows", "environments"]);

  it("keeps the existing default columns until the first move", () => {
    expect(original).toEqual({
      left: ["inbox"],
      right: ["flows", "environments"],
    });
    expect(
      getHomeLayout(["inbox", "flows", "environments", "webs"]).left,
    ).toEqual(["inbox", "webs"]);
  });

  it("swaps tiles within or across columns without mutating the saved layout", () => {
    const swapped = moveHomeTile(original, "flows", "environments");
    expect(swapped.right).toEqual(["environments", "flows"]);
    expect(moveHomeTile(swapped, "inbox", "flows")).toEqual({
      left: ["flows"],
      right: ["environments", "inbox"],
    });
    expect(original.right).toEqual(["flows", "environments"]);
  });

  it("moves to the end of a column and accepts drops into an empty column", () => {
    const singleColumn = moveHomeTile(original, "inbox", "right");
    expect(singleColumn).toEqual({
      left: [],
      right: ["flows", "environments", "inbox"],
    });
    expect(moveHomeTile(singleColumn, "environments", "left")).toEqual({
      left: ["environments"],
      right: ["flows", "inbox"],
    });
  });

  it("ignores no-op and stale drops", () => {
    expect(moveHomeTile(original, "inbox", "inbox")).toBe(original);
    expect(moveHomeTile(original, "environments", "right")).toBe(original);
    expect(moveHomeTile(original, "inbox", "missing")).toBe(original);
    expect(moveHomeTile(original, "missing", "right")).toBe(original);
  });

  it("preserves hidden tiles and includes newly enabled sections just once", () => {
    const saved = moveHomeTile(original, "inbox", "environments");
    const updated = getHomeLayout(["flows", "environments", "webs"], saved);
    expect(updated).toEqual({
      left: ["environments", "webs"],
      right: ["flows", "inbox"],
    });
    expect(
      getHomeLayout(["inbox", "flows", "environments", "webs"], updated),
    ).toEqual(updated);
  });

  it("keeps the layout through other preference updates and clears it on reset", () => {
    const preferences = mergeUserPreferences(undefined, {
      homeLayout: original,
    });
    const hidden = mergeUserPreferences(preferences, {
      homeSections: { inbox: false },
      sidebarSections: { favorites: { expanded: false } },
    });
    expect(hidden.homeLayout).toEqual(original);
    const reset = mergeUserPreferences(hidden, {
      homeLayout: null,
      homeSections: defaultHomeSections,
    });
    expect(reset.homeLayout).toBeUndefined();
    expect(reset.homeSections).toEqual(defaultHomeSections);
    expect(reset.sidebarSections.favorites.expanded).toBe(false);
  });
});
