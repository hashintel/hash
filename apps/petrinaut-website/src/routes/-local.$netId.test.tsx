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

import {
  emptySDCPN,
  saveNetInStorage,
} from "../main/app/local-storage-demo/use-local-storage-sdcpns";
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
  vi.restoreAllMocks();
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

const save = (title: string) =>
  saveNetInStorage(localStorage, { petriNetDefinition: emptySDCPN, title });

const openDocument = () => screen.getByTestId("document").textContent;

test("opens the net the URL names, not the most recently edited one", async () => {
  const first = save("First");
  save("Second");

  await open(`/local/${first.id}`);

  expect((await screen.findByTestId("document")).textContent).toBe(first.id);
});

test("opening another net pushes its URL without the old search, and Back and Forward reopen the net each URL names", async () => {
  const first = save("First");
  const second = save("Second");
  const router = await open(`/local/${first.id}?subnet=subnet-1`);
  opening.netId = second.id;

  fireEvent.click(await screen.findByRole("button", { name: "Open" }));
  await waitFor(() => expect(openDocument()).toBe(second.id));
  expect(router.state.location.pathname).toBe(`/local/${second.id}`);
  expect(router.state.location.search).toEqual({});

  act(() => router.history.back());
  await waitFor(() => expect(openDocument()).toBe(first.id));
  expect(router.state.location.search).toEqual({ subnet: "subnet-1" });

  act(() => router.history.forward());
  await waitFor(() => expect(openDocument()).toBe(second.id));
});

test("the home page opens the most recently edited net at its URL", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(0);
  save("First");
  vi.setSystemTime(1_000);
  const second = save("Second");
  vi.useRealTimers();

  const router = await open("/?subnet=subnet-1");

  expect(router.state.location.pathname).toBe(`/local/${second.id}`);
  expect(router.state.location.search).toEqual({ subnet: "subnet-1" });
});

test("the home page saves a net when the browser holds none", async () => {
  const router = await open("/");

  const netId = router.state.location.pathname.split("/").at(-1) ?? "";
  expect(router.state.location.pathname).toMatch(/^\/local\/[0-9a-f-]{36}$/u);
  expect(localStorage.getItem("petrinaut-sdcpn")).toContain(netId);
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

test("the home page reports any other failure in its own words, not as a refused save", async () => {
  vi.spyOn(crypto, "randomUUID").mockImplementation(() => {
    throw new TypeError("crypto.randomUUID is not a function");
  });

  const router = await open("/");

  expect(router.state.location.pathname).toBe("/");
  expect(await screen.findByText("Couldn't open your documents")).toBeTruthy();
  expect(screen.getByText("crypto.randomUUID is not a function")).toBeTruthy();
  expect(screen.queryByText("Couldn't save a document")).toBeNull();
});

test("the home page opens the latest net this build reads, and keeps the one it cannot read", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(0);
  const readable = save("Readable");
  vi.useRealTimers();
  const unreadable = {
    id: "0b9c7f0e-5d0a-4f43-9a55-7f6f3c1f2a10",
    title: "Saved by another build",
    lastUpdated: new Date(1_000).toISOString(),
    revisionId: "unreadable-revision",
    sdcpn: {
      ...emptySDCPN,
      // The id conversion fails on a place with no id.
      places: [
        {
          name: "Space",
          colorId: null,
          dynamicsEnabled: false,
          differentialEquationId: null,
          x: 0,
          y: 0,
        },
      ],
    },
  };
  const stored = JSON.parse(
    localStorage.getItem("petrinaut-sdcpn") ?? "{}",
  ) as Record<string, unknown>;
  localStorage.setItem(
    "petrinaut-sdcpn",
    JSON.stringify({ ...stored, [unreadable.id]: unreadable }),
  );

  const router = await open("/");

  expect(router.state.location.pathname).toBe(`/local/${readable.id}`);
  expect(
    (
      JSON.parse(localStorage.getItem("petrinaut-sdcpn") ?? "{}") as Record<
        string,
        unknown
      >
    )[unreadable.id],
  ).toStrictEqual(unreadable);
});
