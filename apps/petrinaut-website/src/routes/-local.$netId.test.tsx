/**
 * @vitest-environment jsdom
 */
import {
  createMemoryHistory,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { forgetTabRepo } from "../main/app/local-storage-demo/documents/automerge/testing/memory-tab-repo";
import { listedNets } from "../main/app/local-storage-demo/documents/automerge/testing/stored-nets";
import { tabNetLibrary } from "../main/app/local-storage-demo/documents/net-library";
import { emptySDCPN } from "../main/app/shared/empty-sdcpn";
import { routeTree } from "../routeTree.gen";

import type { ReactNode } from "react";

await vi.hoisted(async () => {
  const { installPetrinautDomShims } =
    await import("@hashintel/brunch-agent/testing/petrinaut-jsdom");
  installPetrinautDomShims();
});

/** The net the stand-in's Open button asks the route to open. */
const opening = vi.hoisted(() => ({ netId: "" }));

vi.mock("../main/app/local-storage-demo/local-storage-demo-app", () => ({
  LocalStorageDemoApp: ({
    netId,
    onOpenNet,
  }: {
    netId: string;
    onOpenNet: (netId: string) => void;
  }) => (
    <>
      <div data-testid="document">{netId}</div>
      <button type="button" onClick={() => onOpenNet(opening.netId)}>
        Open
      </button>
    </>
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
  const entries = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    get length() {
      return entries.size;
    },
    clear: () => entries.clear(),
    getItem: (key: string) => entries.get(key) ?? null,
    key: (index: number) => [...entries.keys()][index] ?? null,
    removeItem: (key: string) => entries.delete(key),
    setItem: (key: string, value: string) => entries.set(key, value),
  } satisfies Storage);
});

afterEach(() => {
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

const save = async (title: string) =>
  (await tabNetLibrary()).create({ definition: emptySDCPN, title });

const openDocument = () => screen.getByTestId("document").textContent;

test("opens the net the URL names, not the most recently edited one", async () => {
  const first = await save("First");
  await save("Second");

  await open(`/local/${first.id}`);

  expect((await screen.findByTestId("document")).textContent).toBe(first.id);
});

test("opening another net pushes its URL without the old search, and Back and Forward reopen the net each URL names", async () => {
  const first = await save("First");
  const second = await save("Second");
  const router = await open(`/local/${first.id}?component=component-1`);
  opening.netId = second.id;

  fireEvent.click(await screen.findByRole("button", { name: "Open" }));
  await waitFor(() => expect(openDocument()).toBe(second.id));
  expect(router.state.location.pathname).toBe(`/local/${second.id}`);
  expect(router.state.location.search).toEqual({});

  act(() => router.history.back());
  await waitFor(() => expect(openDocument()).toBe(first.id));
  expect(router.state.location.search).toEqual({ component: "component-1" });

  act(() => router.history.forward());
  await waitFor(() => expect(openDocument()).toBe(second.id));
});

test("the home page opens the most recently edited net at its URL", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(0);
  await save("First");
  vi.setSystemTime(1_000);
  const second = await save("Second");
  vi.useRealTimers();

  const router = await open("/?component=component-1");

  expect(router.state.location.pathname).toBe(`/local/${second.id}`);
  expect(router.state.location.search).toEqual({ component: "component-1" });
});

test("the home page saves a net when the browser holds none", async () => {
  const router = await open("/");

  const netId = router.state.location.pathname.split("/").at(-1) ?? "";
  expect(router.state.location.pathname).toMatch(/^\/local\/[0-9a-f-]{36}$/u);
  expect(Object.keys(await listedNets())).toEqual([netId]);
  expect((await screen.findByTestId("document")).textContent).toBe(netId);
});

test("the home page explains a storage failure instead of opening an unsaved net", async () => {
  localStorage.setItem = () => {
    throw new DOMException("Storage unavailable", "SecurityError");
  };

  const router = await open("/");

  expect(router.state.location.pathname).toBe("/");
  expect(await screen.findByText("Couldn't save a document")).toBeTruthy();
});
