/** @vitest-environment jsdom */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { Profiler } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { createReadableStore } from "@hashintel/petrinaut-core";

import { UndoRedoContext } from "../../../../../react/document/undo-redo-context";
import { constantStore } from "../../../../../react/shared/use-store";
import { VersionHistoryButton } from "./version-history-button";

import type { NetChange } from "@hashintel/petrinaut-core";

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date(2026, 0, 1, 18, 0, 0));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const changeAt = (second: number): NetChange => ({
  id: `change-${second}`,
  action: "addPlace",
  time: new Date(2026, 0, 1, 12, 0, second).getTime(),
});

const open = () =>
  fireEvent.click(screen.getByRole("button", { name: "Recent changes" }));
const listed = () => screen.findAllByText(/^12:00:0\d$/);

const renderButton = (
  initial: readonly NetChange[] = [changeAt(1), changeAt(2), changeAt(3)],
) => {
  const changes = createReadableStore(initial);
  const restore = vi.fn(() => true);
  const onRender = vi.fn();
  render(
    <UndoRedoContext
      value={{
        undo: vi.fn(),
        redo: vi.fn(),
        restore,
        canUndo: constantStore(true),
        canRedo: constantStore(false),
        changes,
      }}
    >
      <Profiler id="button" onRender={onRender}>
        <VersionHistoryButton />
      </Profiler>
    </UndoRedoContext>,
  );
  return { changes, restore, onRender };
};

it("renders nothing as changes are made while the menu is closed", () => {
  const { changes, onRender } = renderButton();
  onRender.mockClear();

  changes.set([...changes.get(), changeAt(4)]);

  expect(onRender).not.toHaveBeenCalled();
});

it("lists the changes, newest first, once the menu opens", async () => {
  renderButton();

  open();

  expect((await listed()).map((item) => item.textContent)).toEqual([
    "12:00:03",
    "12:00:02",
    "12:00:01",
  ]);
});

it("says what each change did and who made it", async () => {
  renderButton([
    { id: "first", time: 0 },
    { ...changeAt(1), author: { id: "ada", name: "Ada" } },
    { ...changeAt(2), action: "undo" },
    { ...changeAt(3), action: "toString" },
  ]);
  open();

  await listed();
  expect(
    screen.getAllByRole("menuitem").map((item) => item.textContent),
  ).toEqual([
    "Edited the net12:00:03",
    "Undid a change12:00:02",
    "Added a placeAda · 12:00:01",
    "First version",
  ]);
});

it("follows a change made while the menu is open", async () => {
  const { changes } = renderButton();
  open();
  await listed();

  act(() => changes.set([...changes.get(), changeAt(4)]));

  expect(await listed()).toHaveLength(4);
});

it("brings back the net of the change that is chosen", async () => {
  const { restore } = renderButton();
  open();

  await listed();
  const first = () => screen.getByRole("menuitem", { name: /12:00:01/ });
  fireEvent.pointerDown(first());
  await waitFor(() => expect(first().dataset.highlighted).toBe(""));
  fireEvent.click(first());

  await waitFor(() =>
    expect(restore).toHaveBeenCalledExactlyOnceWith("change-1"),
  );
});

it("gives the day of a change made before today", async () => {
  renderButton([
    { id: "earlier", time: new Date(2025, 11, 24, 9, 30, 0).getTime() },
  ]);
  open();

  expect(await screen.findByText("24 Dec, 09:30:00")).toBeTruthy();
});

it("lists the last fifty changes", async () => {
  renderButton(Array.from({ length: 59 }, (_, second) => changeAt(second)));
  open();

  const items = await screen.findAllByText(/^12:00:\d\d$/);
  expect(items).toHaveLength(50);
  expect(items[0]!.textContent).toBe("12:00:58");
});
