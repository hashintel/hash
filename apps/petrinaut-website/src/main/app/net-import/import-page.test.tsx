/** @vitest-environment jsdom */
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { toPetrinautId } from "@hashintel/petrinaut-core";

import { memoryLocalStorage } from "../local-storage-demo/documents/automerge/testing/memory-storage";
import { forgetTabRepo } from "../local-storage-demo/documents/automerge/testing/memory-tab-repo";
import { tabNetLibrary } from "../local-storage-demo/documents/net-library";
import { emptySDCPN } from "../shared/empty-sdcpn";
import { ImportPage } from "./import-page";
import { readLeftNets, recordAnswer } from "./left-nets";
import { storedNetsKey } from "./read-stored-nets";
import {
  importFromDialog,
  leaveEveryNet,
} from "./testing/answer-import-dialog";
import { saveNetsInLocalStorage } from "./testing/saved-nets";

// Each test has a repo of its own, kept in memory.
vi.mock(
  "../local-storage-demo/documents/automerge/tab-repo",
  () =>
    import("../local-storage-demo/documents/automerge/testing/memory-tab-repo"),
);

/**
 * Node 25 and later supply their own `localStorage` global, which shadows
 * jsdom's and has no `setItem`. An in-memory store gives the page one on
 * every version.
 */
beforeEach(() => {
  vi.stubGlobal("localStorage", memoryLocalStorage());
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  forgetTabRepo();
  vi.unstubAllGlobals();
});

const olderId = toPetrinautId("older");
const newerId = toPetrinautId("newer");

/** A browser that saved two nets before nets were kept in Automerge. */
const saveTwoNets = () =>
  saveNetsInLocalStorage(localStorage, [
    { id: olderId, title: "Older", lastUpdated: "2026-01-05T10:00:00.000Z" },
    { id: newerId, title: "Newer", lastUpdated: "2026-03-20T10:00:00.000Z" },
  ]);

const openPage = async () => {
  const onDone = vi.fn<(netId: string | null) => void>();
  render(<ImportPage library={await tabNetLibrary()} onDone={onDone} />);
  return onDone;
};

test("imports the saved nets and reports the one edited last", async () => {
  const saved = saveTwoNets();
  const onDone = await openPage();

  await importFromDialog("Import 2 nets");

  expect(onDone).toHaveBeenCalledExactlyOnceWith(newerId);
  expect(
    (await tabNetLibrary()).nets
      .get()
      .map(({ id }) => id)
      .toSorted(),
  ).toEqual([newerId, olderId].toSorted());
  expect(localStorage.getItem(storedNetsKey)).toBe(saved);
});

test("offers the nets the visitor left before as well", async () => {
  saveTwoNets();
  recordAnswer(localStorage, { left: [olderId, newerId], imported: [] });
  await openPage();

  await screen.findByRole("dialog", { name: "Import your nets" });

  screen.getByRole("radio", { name: /All 2 nets/ });
});

test("reports that no net was imported, and remembers the nets left", async () => {
  saveTwoNets();
  const onDone = await openPage();

  await leaveEveryNet();

  expect(onDone).toHaveBeenCalledExactlyOnceWith(null);
  expect(readLeftNets(localStorage)).toEqual([newerId, olderId]);
});

test("leaves out the nets that are imported already", async () => {
  saveTwoNets();
  await (
    await tabNetLibrary()
  ).importNet({
    id: newerId,
    title: "Newer",
    definition: emptySDCPN,
    lastUpdated: "2026-03-20T10:00:00.000Z",
  });
  await openPage();

  await screen.findByRole("dialog", { name: "Import your nets" });

  screen.getByRole("radio", { name: /Import it/ });
  screen.getByText("Older");
});

test("says so when the browser has no net to import", async () => {
  await openPage();

  screen.getByRole("heading", { name: "Nothing to import" });
  expect(screen.queryByRole("dialog")).toBeNull();
  expect(
    screen
      .getByRole("link", { name: "Back to Petrinaut" })
      .getAttribute("href"),
  ).toBe("/");
});

test("names the saved entries that cannot be read when there is no net to import", async () => {
  localStorage.setItem(
    storedNetsKey,
    JSON.stringify({
      damaged: { id: "damaged", title: "Warehouse flows", sdcpn: 42 },
    }),
  );
  await openPage();

  screen.getByRole("heading", { name: "Nothing to import" });
  screen.getByText(/1 saved net can’t be read.*“Warehouse flows”/);
});
