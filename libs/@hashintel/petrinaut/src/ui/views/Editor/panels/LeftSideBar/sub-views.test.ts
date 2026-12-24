import { describe, expect, it } from "vitest";

import { leftSidebarSubViews } from "./sub-views";

const subViews = (state: Partial<Parameters<typeof leftSidebarSubViews>[0]>) =>
  leftSidebarSubViews({
    composesOnly: false,
    compositionInterfaceOn: false,
    offersLibraries: true,
    listsDefinitions: false,
    ...state,
  });

const titles = (
  state: Partial<Parameters<typeof leftSidebarSubViews>[0]>,
): string[] => subViews(state).map((subView) => subView.title);

describe("the left sidebar's sub-views", () => {
  it("hides the Nets and Components panels until the composition interface is on", () => {
    expect(titles({})).toEqual(["Entities"]);
    expect(titles({ compositionInterfaceOn: true })).toEqual([
      "Entities",
      "Nets",
      "Components",
    ]);
  });

  it("shows the Components panel alone in an editor that only composes", () => {
    expect(
      titles({ composesOnly: true, compositionInterfaceOn: true }),
    ).toEqual(["Components"]);
  });

  it("lists the entities as a tree or as definitions, under one header", () => {
    const [tree] = subViews({ compositionInterfaceOn: true });
    const [definitions, ...rest] = subViews({
      compositionInterfaceOn: true,
      listsDefinitions: true,
    });

    expect(definitions?.id).not.toBe(tree?.id);
    expect(definitions?.titleComponent).toBe(tree?.titleComponent);
    expect(definitions?.headerAction).toBe(tree?.headerAction);
    expect(rest.map((subView) => subView.title)).toEqual([
      "Nets",
      "Components",
    ]);
  });

  it("has no Components panel where the host offers no library", () => {
    expect(
      titles({ compositionInterfaceOn: true, offersLibraries: false }),
    ).toEqual(["Entities", "Nets"]);
  });
});
