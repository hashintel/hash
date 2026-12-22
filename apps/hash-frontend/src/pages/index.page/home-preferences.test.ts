import { describe, expect, it } from "vitest";

import {
  defaultHomeSections,
  mergeUserPreferences,
} from "../../shared/use-user-preferences";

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
