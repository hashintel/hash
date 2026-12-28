/**
 * @vitest-environment jsdom
 */
import {
  createMemoryHistory,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { toPetrinautId } from "@hashintel/petrinaut-core";

import { memoryLocalStorage } from "../main/app/local-storage-demo/documents/automerge/testing/memory-storage";
import {
  blockTabRepo,
  forgetTabRepo,
} from "../main/app/local-storage-demo/documents/automerge/testing/memory-tab-repo";
import { listedNets } from "../main/app/local-storage-demo/documents/automerge/testing/stored-nets";
import { tabNetLibrary } from "../main/app/local-storage-demo/documents/net-library";
import { readLeftNets } from "../main/app/net-import/left-nets";
import { storedNetsKey } from "../main/app/net-import/read-stored-nets";
import {
  importFromDialog,
  leaveEveryNet,
} from "../main/app/net-import/testing/answer-import-dialog";
import { saveNetsInLocalStorage } from "../main/app/net-import/testing/saved-nets";
import { emptySDCPN } from "../main/app/shared/empty-sdcpn";
import { routeTree } from "../routeTree.gen";

import type { ReactNode } from "react";

await vi.hoisted(async () => {
  const { installPetrinautDomShims } =
    await import("@hashintel/brunch-agent/testing/petrinaut-jsdom");
  installPetrinautDomShims();
});

vi.mock("../main/app/local-storage-demo/local-storage-demo-app", () => ({
  LocalStorageDemoApp: ({ netId }: { netId: string }) => (
    <div data-testid="document">{netId}</div>
  ),
}));
vi.mock("../main/app/optimization-demo/browser-optimization-provider", () => ({
  BrowserOptimizationProvider: ({ children }: { children: ReactNode }) =>
    children,
}));
// Each test has a repo of its own, kept in memory.
vi.mock(
  "../main/app/local-storage-demo/documents/automerge/tab-repo",
  () =>
    import("../main/app/local-storage-demo/documents/automerge/testing/memory-tab-repo"),
);

/**
 * Node 25 and later supply their own `localStorage` global, which shadows
 * jsdom's and has no `setItem`. An in-memory store gives the routes one on
 * every version.
 */
beforeEach(() => {
  vi.stubGlobal("scrollTo", vi.fn());
  vi.stubGlobal("localStorage", memoryLocalStorage());
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  forgetTabRepo();
  vi.unstubAllGlobals();
});

const open = async (path: string) => {
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  await act(async () => {
    await router.load();
  });
  render(<RouterProvider router={router} />);
  return router;
};

const olderId = toPetrinautId("older");
const newerId = toPetrinautId("newer");

/** A browser that saved two nets before nets were kept in Automerge. */
const saveTwoNets = () =>
  saveNetsInLocalStorage(localStorage, [
    { id: olderId, title: "Older", lastUpdated: "2026-01-05T10:00:00.000Z" },
    { id: newerId, title: "Newer", lastUpdated: "2026-03-20T10:00:00.000Z" },
  ]);

const openDocument = () => screen.getByTestId("document").textContent;

test("the home page sends a visitor who only has saved nets to the import, with its search", async () => {
  saveTwoNets();

  const router = await open("/?component=component-1");

  expect(router.state.location.pathname).toBe("/import");
  expect(router.state.location.search).toEqual({ component: "component-1" });
  await screen.findByRole("dialog", { name: "Import your nets" });
  // No net is started for a visitor who has not answered yet.
  expect(await listedNets()).toEqual({});
});

test("the import opens the imported net edited last, in place of its own page", async () => {
  const saved = saveTwoNets();
  const router = await open("/?component=component-1");

  await importFromDialog("Import 2 nets");

  await waitFor(() =>
    expect(router.state.location.pathname).toBe(`/local/${newerId}`),
  );
  expect(router.state.location.search).toEqual({ component: "component-1" });
  expect(openDocument()).toBe(newerId);
  expect(Object.keys(await listedNets()).toSorted()).toEqual(
    [newerId, olderId].toSorted(),
  );
  expect(localStorage.getItem(storedNetsKey)).toBe(saved);
  // Back does not return to the import.
  expect(router.history.canGoBack()).toBe(false);
});

test("a visitor who imports no net gets a new one, and is not asked again", async () => {
  saveTwoNets();
  const router = await open("/");

  await leaveEveryNet();

  await waitFor(() =>
    expect(router.state.location.pathname).toMatch(/^\/local\/[0-9a-f-]{36}$/u),
  );
  const netId = router.state.location.pathname.split("/").at(-1) ?? "";
  expect(Object.keys(await listedNets())).toEqual([netId]);
  expect(readLeftNets(localStorage)).toEqual([newerId, olderId]);
  expect(openDocument()).toBe(netId);
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("the home page opens the latest net of a visitor who has some, and offers the saved ones over it", async () => {
  const library = await tabNetLibrary();
  const listed = await library.create({
    title: "Listed",
    definition: emptySDCPN,
  });
  saveTwoNets();

  const router = await open("/");

  expect(router.state.location.pathname).toBe(`/local/${listed.id}`);
  await screen.findByRole("dialog", { name: "Import your nets" });
  expect(openDocument()).toBe(listed.id);

  await importFromDialog("Import 2 nets");

  // The visitor stays on the net they were on.
  expect(router.state.location.pathname).toBe(`/local/${listed.id}`);
  expect(Object.keys(await listedNets()).toSorted()).toEqual(
    [listed.id, newerId, olderId].toSorted(),
  );
});

test("the address of a saved net offers the import, and stays on that net once it is imported", async () => {
  saveTwoNets();
  const router = await open(`/local/${olderId}`);

  await screen.findByRole("dialog", { name: "Import your nets" });
  await importFromDialog("Import 2 nets");

  // The page opens the net its address names.
  expect(router.state.location.pathname).toBe(`/local/${olderId}`);
  expect(Object.keys(await listedNets()).toSorted()).toEqual(
    [newerId, olderId].toSorted(),
  );
});

test("the import page says so when there is nothing to import", async () => {
  const router = await open("/import");

  await screen.findByRole("heading", { name: "Nothing to import" });
  expect(router.state.location.pathname).toBe("/import");
  expect(screen.queryByRole("dialog")).toBeNull();
});

test("the import page offers the nets a visitor left before", async () => {
  saveTwoNets();
  const first = await open("/");
  await leaveEveryNet();
  await waitFor(() =>
    expect(first.state.location.pathname).toMatch(/^\/local\//u),
  );
  cleanup();

  const router = await open("/import");
  await importFromDialog("Import 2 nets");

  await waitFor(() =>
    expect(router.state.location.pathname).toBe(`/local/${newerId}`),
  );
});

test("the import page explains a browser whose storage does not open", async () => {
  saveTwoNets();
  blockTabRepo(new Error("The database is blocked"));

  await open("/import");

  expect(await screen.findByText("Couldn't save a document")).toBeTruthy();
  expect(screen.queryByRole("dialog")).toBeNull();
});
