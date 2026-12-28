/** @vitest-environment jsdom */
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { toPetrinautId } from "@hashintel/petrinaut-core";

import { memoryLocalStorage } from "../local-storage-demo/documents/automerge/testing/memory-storage";
import { forgetTabRepo } from "../local-storage-demo/documents/automerge/testing/memory-tab-repo";
import { storeNet } from "../local-storage-demo/documents/automerge/testing/stored-nets";
import { tabNetLibrary } from "../local-storage-demo/documents/net-library";
import { emptySDCPN } from "../shared/empty-sdcpn";
import { readLeftNets, recordAnswer } from "./left-nets";
import { storedNetsKey } from "./read-stored-nets";
import { StoredNetsOffer } from "./stored-nets-offer";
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

const openNetId = toPetrinautId("open");
const olderId = toPetrinautId("older");
const newerId = toPetrinautId("newer");

/** A browser that saved two nets before nets were kept in Automerge. */
const saveTwoNets = () =>
  saveNetsInLocalStorage(localStorage, [
    { id: olderId, title: "Older", lastUpdated: "2026-01-05T10:00:00.000Z" },
    { id: newerId, title: "Newer", lastUpdated: "2026-03-20T10:00:00.000Z" },
  ]);

/** A net the visitor's library lists, which the page is open on. */
const openNet = () =>
  storeNet({
    id: openNetId,
    title: "Open",
    definition: emptySDCPN,
    lastUpdated: "2026-04-01T10:00:00.000Z",
  });

const listedIds = async () =>
  (await tabNetLibrary()).nets
    .get()
    .map(({ id }) => id)
    .toSorted();

const offerAt = (netId: string) => {
  const onOpenNet = vi.fn<(netId: string) => void>();
  render(<StoredNetsOffer netId={netId} onOpenNet={onOpenNet} />);
  return onOpenNet;
};

/** Lets the offer open the library and decide what to show. */
const settled = () =>
  act(async () => {
    await tabNetLibrary();
  });

test("offers the saved nets over the page of a net, and imports them into the library", async () => {
  await openNet();
  const saved = saveTwoNets();
  const onOpenNet = offerAt(openNetId);

  await screen.findByRole("dialog", { name: "Import your nets" });
  await importFromDialog("Import 2 nets");

  expect(await listedIds()).toEqual([newerId, olderId, openNetId].toSorted());
  expect(readLeftNets(localStorage)).toEqual([]);
  // The visitor stays on the net they were on.
  expect(onOpenNet).not.toHaveBeenCalled();
  // The saved nets stay where they were, as they were.
  expect(localStorage.getItem(storedNetsKey)).toBe(saved);
});

test("remembers the nets a visitor leaves, and does not offer them again", async () => {
  await openNet();
  const saved = saveTwoNets();
  const { unmount } = render(
    <StoredNetsOffer netId={openNetId} onOpenNet={() => {}} />,
  );

  await leaveEveryNet();

  expect(readLeftNets(localStorage)).toEqual([newerId, olderId]);
  expect(await listedIds()).toEqual([openNetId]);
  expect(localStorage.getItem(storedNetsKey)).toBe(saved);

  unmount();
  offerAt(openNetId);
  await settled();

  expect(screen.queryByRole("dialog")).toBeNull();
});

test("offers only the nets the visitor has not answered about", async () => {
  await openNet();
  saveTwoNets();
  recordAnswer(localStorage, { left: [olderId], imported: [] });
  offerAt(openNetId);

  await screen.findByRole("dialog", { name: "Import your nets" });

  // One net is offered without a list.
  screen.getByRole("radio", { name: /Import it/ });
  screen.getByText("Newer");
  expect(screen.queryByText("Older")).toBeNull();
});

test("shows nothing in a browser that saved no net", async () => {
  await openNet();
  offerAt(openNetId);
  await settled();

  expect(screen.queryByRole("dialog")).toBeNull();
});

test("shows nothing once every saved net is imported", async () => {
  await openNet();
  saveTwoNets();
  const library = await tabNetLibrary();
  await library.importNet({
    id: olderId,
    title: "Older",
    definition: emptySDCPN,
    lastUpdated: "2026-01-05T10:00:00.000Z",
  });
  await library.importNet({
    id: newerId,
    title: "Newer",
    definition: emptySDCPN,
    lastUpdated: "2026-03-20T10:00:00.000Z",
  });
  offerAt(openNetId);
  await settled();

  expect(screen.queryByRole("dialog")).toBeNull();
});

test("at the address of a saved net, imports it for the page to open", async () => {
  saveTwoNets();
  const onOpenNet = offerAt(olderId);

  await screen.findByRole("dialog", { name: "Import your nets" });
  await importFromDialog("Import 2 nets");

  expect(await listedIds()).toEqual([newerId, olderId].toSorted());
  // The page opens the net its address names, now that the library lists it.
  expect(onOpenNet).not.toHaveBeenCalled();
});

test("at the address of a saved net the visitor left before, offers that net again", async () => {
  saveTwoNets();
  recordAnswer(localStorage, { left: [olderId, newerId], imported: [] });
  offerAt(olderId);

  await screen.findByRole("dialog", { name: "Import your nets" });

  screen.getByRole("radio", { name: /Import it/ });
  screen.getByText("Older");
  expect(screen.queryByText("Newer")).toBeNull();

  await importFromDialog("Import 1 net");

  // The net is imported now, and the other one is still left.
  expect(readLeftNets(localStorage)).toEqual([newerId]);
});

test("opens the imported net edited last when the visitor leaves out the net the address names", async () => {
  saveNetsInLocalStorage(localStorage, [
    { id: olderId, title: "Older", lastUpdated: "2026-01-05T10:00:00.000Z" },
    { id: newerId, title: "Newer", lastUpdated: "2026-03-20T10:00:00.000Z" },
    {
      id: openNetId,
      title: "Named",
      lastUpdated: "2026-02-10T10:00:00.000Z",
    },
  ]);
  const onOpenNet = offerAt(openNetId);

  await screen.findByRole("dialog", { name: "Import your nets" });
  fireEvent.click(screen.getByRole("radio", { name: /Choose nets/ }));
  fireEvent.click(screen.getByRole("checkbox", { name: /Named/ }));
  await importFromDialog("Import 2 nets");

  expect(onOpenNet).toHaveBeenCalledExactlyOnceWith(newerId);
  expect(readLeftNets(localStorage)).toEqual([openNetId]);
});

test("stays on the page when the visitor imports no net at the address of a saved one", async () => {
  saveTwoNets();
  const onOpenNet = offerAt(olderId);

  await leaveEveryNet();

  expect(onOpenNet).not.toHaveBeenCalled();
  expect(await listedIds()).toEqual([]);
});

test("does not remember a net whose import failed, so it is offered on the next visit", async () => {
  await openNet();
  saveTwoNets();
  const library = await tabNetLibrary();
  vi.spyOn(library, "importNet").mockRejectedValue(
    new Error("Couldn't save the net: browser storage is full or blocked"),
  );
  const { unmount } = render(
    <StoredNetsOffer netId={openNetId} onOpenNet={() => {}} />,
  );

  await screen.findByRole("dialog", { name: "Import your nets" });
  await importFromDialog("Import 2 nets");

  expect(readLeftNets(localStorage)).toEqual([]);

  unmount();
  offerAt(openNetId);

  await screen.findByRole("dialog", { name: "Import your nets" });
});
