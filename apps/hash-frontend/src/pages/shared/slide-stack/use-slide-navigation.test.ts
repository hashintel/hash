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
  it("leaves navigation alone when opening the editor from a deep link", () => {
    router.asPath = slide;
    const { result, rerender } = renderHook(() => useSlideNavigation());
    expect(result.current.items[0]?.item).toEqual(item);
    act(() => result.current.closeSlideStack());
    expect(router.replace).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
    const editor = `${airport}/views/operations/edit`;
    router.asPath = editor;
    rerender();
    expect(result.current.cameFromSlide).toBe(true);
    const fresh = renderHook(() => useSlideNavigation());
    expect(fresh.result.current.cameFromSlide).toBe(false);
    router.asPath = airport;
    rerender();
    router.asPath = editor;
    rerender();
    expect(result.current.cameFromSlide).toBe(false);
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
