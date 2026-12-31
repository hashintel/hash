/**
 * @vitest-environment jsdom
 */
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { memoryLocalStorage } from "./automerge/testing/memory-storage";
import {
  blockTabRepo,
  forgetTabRepo,
} from "./automerge/testing/memory-tab-repo";
import { storedNet, storeNet } from "./automerge/testing/stored-nets";
import { useLibraryDocumentRepository } from "./use-library-document-repository";

import type { SDCPN } from "@hashintel/petrinaut-core";

vi.mock(
  "./automerge/tab-repo",
  () => import("./automerge/testing/memory-tab-repo"),
);

const netOneId = "6f0c1d1e-8a4b-4c57-9d53-2b1f0a7e4c11";
const netTwoId = "0b7a4c11-2b1f-4c57-9d53-8a4b6f0c1d1e";

const emptyNet: SDCPN = {
  places: [],
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
};

/** The repository as the demo mounts it, once the browser's storage is open. */
const mountRepository = async (documentId: string) => {
  const onOpen = vi.fn();
  const hook = renderHook(() =>
    useLibraryDocumentRepository({ documentId, onOpen }),
  );
  await waitFor(() => expect(hook.result.current.status.state).toBe("ready"));
  return { repository: () => hook.result.current, onOpen };
};

describe("the demo's document repository", () => {
  beforeEach(() => {
    vi.stubGlobal("localStorage", memoryLocalStorage());
  });
  afterEach(() => {
    forgetTabRepo();
    vi.unstubAllGlobals();
  });

  test("is loading until the browser's storage is open", () => {
    const { result } = renderHook(() =>
      useLibraryDocumentRepository({ documentId: netOneId, onOpen: vi.fn() }),
    );

    expect(result.current.status).toEqual({ state: "loading" });
    expect(result.current.records).toEqual([]);
    expect(result.current.current).toBeNull();
  });

  test("lists the nets of this browser, and names the open one", async () => {
    await storeNet({
      id: netOneId,
      title: "Queueing",
      definition: emptyNet,
      lastUpdated: "2020-01-01T00:00:00.000Z",
    });
    await storeNet({
      id: netTwoId,
      title: "Supply chain",
      definition: emptyNet,
      lastUpdated: "2020-01-02T00:00:00.000Z",
    });

    const { repository } = await mountRepository(netTwoId);

    expect(repository().records).toEqual([
      {
        documentId: netOneId,
        title: "Queueing",
        lastUpdated: "2020-01-01T00:00:00.000Z",
      },
      {
        documentId: netTwoId,
        title: "Supply chain",
        lastUpdated: "2020-01-02T00:00:00.000Z",
      },
    ]);
    expect(repository().current?.title).toBe("Supply chain");
  });

  test("has no open document when the browser does not list the id", async () => {
    const { repository } = await mountRepository(netOneId);

    expect(repository().current).toBeNull();
  });

  test("lists a net stored elsewhere in this browser as soon as it is stored", async () => {
    const { repository } = await mountRepository(netOneId);

    await act(() =>
      storeNet({
        id: netTwoId,
        title: "Supply chain",
        definition: emptyNet,
        lastUpdated: "2020-01-02T00:00:00.000Z",
      }),
    );

    expect(repository().records.map(({ title }) => title)).toEqual([
      "Supply chain",
    ]);
  });

  test("stores a new document and lists it", async () => {
    const { repository } = await mountRepository(netOneId);

    const created = await act(() =>
      repository().actions.create({ title: "Created", definition: emptyNet }),
    );

    expect(repository().records).toEqual([created]);
    expect((await storedNet(created.documentId)).title).toBe("Created");
  });

  test("asks the host to open another document, and not the open one", async () => {
    const { repository, onOpen } = await mountRepository(netOneId);

    repository().open(netOneId);
    repository().open(netTwoId);

    expect(onOpen.mock.calls).toEqual([[netTwoId]]);
  });

  test("opens a stored document for editing", async () => {
    await storeNet({
      id: netOneId,
      title: "Queueing",
      definition: emptyNet,
      lastUpdated: "2020-01-01T00:00:00.000Z",
    });
    const { repository } = await mountRepository(netOneId);

    const opened = await repository().edit(netOneId);

    expect(opened.handle.id).toBe(netOneId);
    expect(opened.handle.doc()).toMatchObject(emptyNet);
    expect(opened.readTitle()).toBe("Queueing");
  });

  test("says why when the browser's storage cannot be opened", async () => {
    blockTabRepo(new Error("The database is blocked"));

    const { result } = renderHook(() =>
      useLibraryDocumentRepository({ documentId: netOneId, onOpen: vi.fn() }),
    );

    await waitFor(() =>
      expect(result.current.status).toEqual({
        state: "failed",
        message: "The database is blocked",
      }),
    );
  });
});
