// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { useOpenViews } from "./use-open-views";

import type { View } from "../model";

const traffic = { id: "traffic", name: "Passenger traffic" } as View;
const gates = { id: "gates", name: "Gate capacity" } as View;
const regional = { id: "regional", name: "Regional airports" } as View;
const page = "/@alice/types/entity-type/airport/v/1";
const views = [traffic, gates, regional];
const options = { page, views, defaultView: traffic };

afterEach(() => sessionStorage.clear());

describe("open view tabs", () => {
  it("keeps the default and opened views in order across built-in tabs and repeat selections", () => {
    const { result, rerender } = renderHook((active?: View) =>
      useOpenViews({ ...options, active }),
    );
    expect(result.current.tabs).toEqual([traffic]);
    rerender(regional);
    rerender(gates);
    rerender(regional);
    rerender(undefined);
    expect(result.current.tabs).toEqual([traffic, regional, gates]);
    act(() => {
      expect(result.current.closeTab(regional.id)).toBe(gates);
    });
    expect(result.current.tabs).toEqual([traffic, gates]);
  });

  it("remembers drag order without changing the shared default or duplicating it", () => {
    const { result, rerender, unmount } = renderHook((active?: View) =>
      useOpenViews({ ...options, active }),
    );
    rerender(gates);
    rerender(regional);
    act(() => result.current.reorderTabs([regional, traffic, gates]));
    rerender(traffic);
    expect(result.current.tabs).toEqual([regional, traffic, gates]);
    act(() => {
      expect(result.current.closeTab(traffic.id)).toBe(gates);
    });
    rerender(gates);
    unmount();
    const restored = renderHook(() => useOpenViews(options));
    expect(restored.result.current.tabs).toEqual([regional, gates]);
    expect(views).toEqual([traffic, gates, regional]);
  });

  it("restores tabs after editing using only the current page's available views", () => {
    const original = renderHook(() =>
      useOpenViews({ ...options, active: gates }),
    );
    original.unmount();
    const other = renderHook(() =>
      useOpenViews({ ...options, page: "/another" }),
    );
    expect(other.result.current.tabs).toEqual([traffic]);
    const renamed = { ...gates, name: "All gates" };
    const { result, rerender } = renderHook(
      (available: View[]) => useOpenViews({ ...options, views: available }),
      { initialProps: [traffic, renamed] },
    );
    expect(result.current.tabs).toEqual([traffic, renamed]);
    rerender([traffic]);
    expect(result.current.tabs).toEqual([traffic]);
  });

  it("can close the default and all other views, then reopen either from the picker", () => {
    const { result, rerender } = renderHook((active?: View) =>
      useOpenViews({ ...options, active }),
    );
    rerender(gates);
    act(() => {
      expect(result.current.closeTab(traffic.id)).toBe(gates);
    });
    expect(result.current.tabs).toEqual([gates]);
    act(() => {
      expect(result.current.closeTab(gates.id)).toBeUndefined();
    });
    rerender(undefined);
    expect(result.current.tabs).toEqual([]);
    rerender(regional);
    expect(result.current.tabs).toEqual([regional]);
    rerender(traffic);
    rerender(undefined);
    expect(result.current.tabs).toEqual([traffic, regional]);
  });

  it("does not automatically open a view when there is no unambiguous default", () => {
    const { result, rerender } = renderHook((active?: View) =>
      useOpenViews({ page, views, active }),
    );
    expect(result.current.tabs).toEqual([]);
    rerender(gates);
    expect(result.current.tabs).toEqual([gates]);
    act(() => {
      expect(result.current.closeTab(gates.id)).toBeUndefined();
    });
    rerender(undefined);
    expect(result.current.tabs).toEqual([]);
  });
});
