import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

/** @vitest-environment jsdom */
import { editNet } from "@hashintel/petrinaut-core";
import { defaultPetrinautNavigationState } from "@hashintel/petrinaut/react";

import {
  forgetTabRepo,
  refuseTabRepoWrites,
} from "../main/app/local-storage-demo/documents/automerge/testing/memory-tab-repo";
import {
  listedNets,
  storedNet,
} from "../main/app/local-storage-demo/documents/automerge/testing/stored-nets";
import { renderEditorWith } from "../main/app/plugins/_shared/testing/render-editor-with";
import { localCopyPlugin } from "./local-copy-plugin";

await vi.hoisted(async () => {
  const { installPetrinautDomShims } =
    await import("@hashintel/brunch-agent/testing/petrinaut-jsdom");
  installPetrinautDomShims();
});

const navigate = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }));
// Each test has a repo of its own, kept in memory.
vi.mock(
  "../main/app/local-storage-demo/documents/automerge/tab-repo",
  () =>
    import("../main/app/local-storage-demo/documents/automerge/testing/memory-tab-repo"),
);

/**
 * Node 25 and later supply their own `localStorage` global, which shadows
 * jsdom's and has no `setItem`. An in-memory store stands in on every version,
 * fresh for each test. Globals stay stubbed after a test: the editor's language
 * server starts lazily, on the `Worker` that `renderEditorWith` stubs.
 */
beforeEach(() => {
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
  navigate.mockReset();
});

/** The one net this browser lists, once the copy has been stored and opened. */
const storedCopy = async () => {
  await waitFor(() => expect(navigate).toHaveBeenCalled());
  const [id] = Object.keys(await listedNets());
  if (id === undefined) {
    throw new Error("The browser lists no net");
  }
  return { id, ...(await storedNet(id)) };
};

test("saves a copy of the read-only net and opens its local URL with the current view", async () => {
  const { handle } = renderEditorWith([localCopyPlugin], {
    navigation: {
      state: { ...defaultPetrinautNavigationState, mode: "simulate" },
      onNavigate: () => {},
    },
    readonly: true,
    title: "SIR model",
  });
  act(() => {
    handle.apply(
      editNet(handle.doc(), (draft) => {
        draft.description = "Susceptible, infected, recovered";
      }),
    );
  });

  fireEvent.click(
    await screen.findByRole("button", { name: "Make a local copy" }),
  );

  const copy = await storedCopy();
  expect(copy.title).toBe("SIR model (copy)");
  expect(copy.petriNetDefinition.description).toBe(
    "Susceptible, infected, recovered",
  );
  expect(copy.petriNetDefinition).toMatchObject(handle.doc());
  expect(navigate).toHaveBeenCalledWith({
    to: "/local/$netId",
    params: { netId: copy.id },
    search: { mode: "simulate" },
  });
});

test("explains a refused save and stays on the page", async () => {
  renderEditorWith([localCopyPlugin], { readonly: true, title: "SIR model" });
  // The profile has its list of nets when the browser runs out of room.
  expect(await listedNets()).toEqual({});
  refuseTabRepoWrites(new DOMException("Storage full", "QuotaExceededError"));

  fireEvent.click(
    await screen.findByRole("button", { name: "Make a local copy" }),
  );

  expect((await screen.findByRole("alert")).textContent).toBe(
    "Couldn't save: browser storage is full or blocked",
  );
  expect(navigate).not.toHaveBeenCalled();
  expect(await listedNets()).toEqual({});
});

test("offers the same copy on the notice of a blocked edit", async () => {
  renderEditorWith([localCopyPlugin], { readonly: true, title: "SIR model" });
  await screen.findByRole("button", { name: "Make a local copy" });

  fireEvent.keyDown(document.body, { key: "n" });
  await screen.findByText("This document is read-only.");
  fireEvent.click(
    within(screen.getByRole("region", { name: /^Notifications/ })).getByRole(
      "button",
      { name: "Make a local copy" },
    ),
  );

  const copy = await storedCopy();
  expect(copy.title).toBe("SIR model (copy)");
  expect(navigate).toHaveBeenCalledWith(
    expect.objectContaining({
      to: "/local/$netId",
      params: { netId: copy.id },
    }),
  );
});
