import { describe, expect, it } from "vitest";

import {
  type AssistantLayoutState,
  getCanvasInsets,
} from "./use-canvas-insets";

const noDocks = { left: 0, right: 0, bottom: 0 };

const noAssistant: AssistantLayoutState = {
  isAiAssistantOpen: false,
  aiAssistantWidth: 500,
  aiAssistantDockHeight: null,
  isAiAssistantCollapsed: false,
};

describe("getCanvasInsets", () => {
  it("passes the docks' insets through", () => {
    expect(getCanvasInsets(noDocks, noAssistant)).toEqual(noDocks);
    expect(
      getCanvasInsets({ left: 320, right: 450, bottom: 180 }, noAssistant),
    ).toEqual({ left: 320, right: 450, bottom: 180 });
  });

  it("leaves the expanded assistant's separate column out of the canvas insets", () => {
    const expanded = { ...noAssistant, isAiAssistantOpen: true };
    expect(getCanvasInsets(noDocks, expanded).right).toBe(0);
    expect(getCanvasInsets({ ...noDocks, right: 450 }, expanded).right).toBe(
      450,
    );
  });

  it("leaves room for a compact voice dock until it expands or closes", () => {
    const compact = {
      ...noAssistant,
      isAiAssistantOpen: true,
      isAiAssistantCollapsed: true,
    };
    expect(getCanvasInsets(noDocks, compact).right).toBe(512);
    expect(
      getCanvasInsets(noDocks, { ...compact, isAiAssistantCollapsed: false })
        .right,
    ).toBe(0);
    expect(getCanvasInsets({ ...noDocks, right: 600 }, compact).right).toBe(
      600,
    );
  });

  it("lets the viewport column clear a compact dock above, while the toolbar stays beside it", () => {
    const compact = {
      ...noAssistant,
      isAiAssistantOpen: true,
      isAiAssistantCollapsed: true,
      aiAssistantDockHeight: 84,
    };
    expect(getCanvasInsets(noDocks, compact)).toEqual({
      left: 0,
      right: 512,
      bottom: 0,
    });
    expect(
      getCanvasInsets(noDocks, compact, { aboveCollapsedDock: true }),
    ).toEqual({ left: 0, right: 0, bottom: 96 });
    expect(
      getCanvasInsets({ left: 0, right: 450, bottom: 180 }, compact, {
        aboveCollapsedDock: true,
      }),
    ).toEqual({ left: 0, right: 450, bottom: 180 });
    expect(
      getCanvasInsets(
        { ...noDocks, bottom: 180 },
        { ...compact, aiAssistantDockHeight: 320 },
        { aboveCollapsedDock: true },
      ),
    ).toEqual({ left: 0, right: 0, bottom: 332 });
  });

  it("ignores a closing dock's last measurement", () => {
    expect(
      getCanvasInsets(
        noDocks,
        { ...noAssistant, aiAssistantDockHeight: 84 },
        { aboveCollapsedDock: true },
      ),
    ).toEqual(noDocks);
  });
});
