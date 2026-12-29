// @vitest-environment jsdom
import { act, renderHook } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

import { useViewEditor } from "./use-view-editor";
import { editViewPath } from "./view-route";

import type { ViewGroup } from "./collection";

const router = vi.hoisted(() => ({
  asPath: "/types",
  push: vi.fn(),
  replace: vi.fn(),
}));
vi.mock("next/router", () => ({ useRouter: () => router }));

const group = {
  kind: "type",
  webId: "ab97f115-83eb-434d-909b-287e98083c1a",
  type: {
    metadata: {
      recordId: { baseUrl: "https://example.com/types/entity-type/airport/" },
    },
  },
  editable: true,
  views: [],
} as unknown as ViewGroup;

afterEach(() => {
  vi.restoreAllMocks();
  router.asPath = "/types";
});

it("opens an editor from a slide without navigating away from unsaved parent drafts", () => {
  const open = vi.spyOn(window, "open").mockReturnValue(null);
  const { result } = renderHook(() =>
    useViewEditor([group], true, false, "definition"),
  );
  act(() =>
    result.current.start(group, undefined, "/@alice/types/entity-type/airport"),
  );
  expect(open).toHaveBeenCalledWith(
    editViewPath("/@alice/types/entity-type/airport?tab=definition", group),
    "_blank",
    "noopener,noreferrer",
  );
  expect(router.push).not.toHaveBeenCalled();
  expect(router.replace).not.toHaveBeenCalled();
});

it("waits for edit access and blocks writes when a refreshed collection is invalid", () => {
  router.asPath = editViewPath("/airport", group);
  const { result, rerender } = renderHook(
    ({ groups, loading }: { groups: ViewGroup[]; loading: boolean }) =>
      useViewEditor(groups, false, loading),
    { initialProps: { groups: [] as ViewGroup[], loading: true } },
  );
  expect(result.current.unavailable).toBe(false);
  rerender({ groups: [group], loading: false });
  expect(result.current.editor).toBeDefined();
  rerender({ groups: [], loading: false });
  expect(result.current.editor).toBeUndefined();
  expect(result.current.unavailable).toBe(true);
});
