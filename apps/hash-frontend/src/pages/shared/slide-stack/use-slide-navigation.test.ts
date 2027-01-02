// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { frontendUrl } from "@local/hash-isomorphic-utils/environment";

import { useSlideNavigation } from "./use-slide-navigation";

import type { SlideItem } from "./types";
import type { VersionedUrl } from "@blockprotocol/type-system";

const router = vi.hoisted(() => ({
  asPath: "/types",
  isReady: true,
  push: vi.fn(),
  replace: vi.fn(),
}));
vi.mock("next/router", () => ({ useRouter: () => router }));
const airport = "/@alice/types/entity-type/airport/v/1";
const item: SlideItem = {
  kind: "entityType",
  itemId: `${frontendUrl}${airport}` as VersionedUrl,
};
const slide = `/types?slide=${airport}`;
const shallow = { shallow: true, scroll: false };
beforeEach(() => {
  vi.clearAllMocks();
  router.asPath = "/types";
});

describe("Types list navigation", () => {
  it("opens the slide, tracks tabs and restores the selected tab on browser navigation", () => {
    const { result, rerender } = renderHook(() => useSlideNavigation());
    act(() => result.current.pushToSlideStack(item));
    expect(router.push).toHaveBeenCalledWith(slide, undefined, shallow);
    router.asPath = slide;
    rerender();
    act(() => result.current.selectTab("definition"));
    const selected = `${slide}&slideTab=definition`;
    expect(router.replace).toHaveBeenCalledWith(selected, undefined, shallow);
    router.asPath = "/types";
    rerender();
    expect(result.current.items).toHaveLength(0);
    router.asPath = selected;
    rerender();
    expect(result.current.items[0]).toMatchObject({ item, tab: "definition" });
    act(() => result.current.dismiss());
    expect(router.replace).toHaveBeenLastCalledWith(
      "/types",
      undefined,
      shallow,
    );
  });
  it("keeps repeated visits distinct through slide and browser history", () => {
    router.asPath = slide;
    const { result, rerender } = renderHook(() => useSlideNavigation());
    const terminal = slide.replace("airport", "terminal");
    const repeat = `${slide}&slideIndex=2`;
    const visit = (path: string, index: number) => {
      router.asPath = path;
      rerender();
      expect(result.current.currentIndex).toBe(index);
    };
    act(() =>
      result.current.pushToSlideStack({
        ...item,
        itemId: item.itemId.replace("airport", "terminal") as VersionedUrl,
      }),
    );
    visit(terminal, 1);
    act(() => result.current.pushToSlideStack(item));
    expect(router.push).toHaveBeenLastCalledWith(repeat, undefined, shallow);
    visit(repeat, 2);
    visit(terminal, 1);
    visit(slide, 0);
    visit(terminal, 1);
    visit(repeat, 2);
    act(() => result.current.selectIndex(1));
    visit(terminal, 1);
    act(() => result.current.selectIndex(0));
    visit(slide, 0);
  });

  it("preserves search restoration when a saved entity replaces a slide", () => {
    const { result } = renderHook(() => useSlideNavigation());
    const onEscape = vi.fn();
    const entity = { kind: "entity", itemId: "123~456" } as SlideItem;
    act(() => result.current.pushToSlideStack({ ...entity, onEscape }));
    act(() => result.current.replaceItem(entity));
    expect(result.current.items[0]?.item.onEscape).toBe(onEscape);
  });

  it("does not change other pages or flow proposal URLs", () => {
    router.asPath = "/entities";
    const other = renderHook(() => useSlideNavigation());
    act(() => other.result.current.pushToSlideStack(item));
    router.asPath = "/types";
    const proposal = renderHook(() => useSlideNavigation((entry) => entry));
    act(() => proposal.result.current.pushToSlideStack(item));
    expect(router.push).not.toHaveBeenCalled();
    expect(router.replace).not.toHaveBeenCalled();
  });
});
