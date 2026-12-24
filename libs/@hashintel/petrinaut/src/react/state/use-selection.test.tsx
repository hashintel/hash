/** @vitest-environment jsdom */
import { cleanup, renderHook } from "@testing-library/react";
import { use } from "react";
import { afterEach, expect, it } from "vitest";

import { EditorContext } from "./editor-context";
import {
  propertiesSelectionOf,
  useLastPropertiesTarget,
  usePropertiesTarget,
} from "./use-selection";

import type { SelectionItem, SelectionMap } from "@hashintel/petrinaut-core";
import type { PropsWithChildren } from "react";

afterEach(cleanup);

const selectionOf = (...items: SelectionItem[]): SelectionMap =>
  new Map(items.map((item) => [item.id, item]));

const place: SelectionItem = { type: "place", id: "place-1" };
const transition: SelectionItem = { type: "transition", id: "transition-1" };

/** Both targets under an editor context whose selection the test sets. */
const renderTargets = (initial: SelectionMap) => {
  const { result: defaults } = renderHook(() => use(EditorContext));
  const base = defaults.current;
  let selection = initial;
  const { result, rerender } = renderHook(
    () => ({ now: usePropertiesTarget(), last: useLastPropertiesTarget() }),
    {
      wrapper: ({ children }: PropsWithChildren) => (
        <EditorContext value={{ ...base, selection }}>{children}</EditorContext>
      ),
    },
  );
  return {
    result,
    select: (next: SelectionMap) => {
      selection = next;
      rerender();
    },
  };
};

it("keeps the last selection's target once nothing is selected", () => {
  const { result, select } = renderTargets(selectionOf(place));
  expect(result.current.last).toEqual({ kind: "single", item: place });

  select(selectionOf());
  expect(result.current.now).toEqual({ kind: "none" });
  expect(result.current.last).toEqual({ kind: "single", item: place });

  select(selectionOf(transition));
  expect(result.current.last).toEqual({ kind: "single", item: transition });
});

it("has no target before anything was selected", () => {
  const { result } = renderTargets(selectionOf());
  expect(result.current.last).toEqual({ kind: "none" });
});

it("shows an entity selected alone while the sidebar lists the tree", () => {
  const selection = selectionOf(place);
  expect(
    propertiesSelectionOf({
      selection,
      globalMode: "edit",
      editViewMode: "canvas",
    }),
  ).toBe(selection);
});

it("leaves an entity selected alone to its cell while the sidebar lists definitions", () => {
  expect(
    propertiesSelectionOf({
      selection: selectionOf(place),
      globalMode: "edit",
      editViewMode: "definitions",
    }).size,
  ).toBe(0);
});

it("shows an entity selected alone outside Edit mode, where the sidebar lists the tree", () => {
  const selection = selectionOf(place);
  expect(
    propertiesSelectionOf({
      selection,
      globalMode: "actual",
      editViewMode: "definitions",
    }),
  ).toBe(selection);
});

it.each<[string, SelectionMap]>([
  ["an arc", selectionOf({ type: "arc", id: "arc-1" })],
  ["a metric", selectionOf({ type: "metric", id: "metric-1" })],
  ["several entities", selectionOf(place, transition)],
])("shows %s while the sidebar lists definitions", (_title, selection) => {
  expect(
    propertiesSelectionOf({
      selection,
      globalMode: "edit",
      editViewMode: "definitions",
    }),
  ).toBe(selection);
});
