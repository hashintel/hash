/**
 * @vitest-environment jsdom
 */
import { isRedirect } from "@tanstack/react-router";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

import { memoryLocalStorage } from "../main/app/local-storage-demo/documents/automerge/testing/memory-storage";
import {
  forgetTabRepo,
  refuseTabRepoWrites,
} from "../main/app/local-storage-demo/documents/automerge/testing/memory-tab-repo";
import {
  listedNets,
  storedNet,
} from "../main/app/local-storage-demo/documents/automerge/testing/stored-nets";
import { Route } from "./new";

// Each test has a repo of its own, kept in memory.
vi.mock(
  "../main/app/local-storage-demo/documents/automerge/tab-repo",
  () =>
    import("../main/app/local-storage-demo/documents/automerge/testing/memory-tab-repo"),
);

const visit = async () => {
  const { beforeLoad } = Route.options;

  if (typeof beforeLoad !== "function") {
    throw new Error("/new should redirect from beforeLoad");
  }

  try {
    // The match arguments go unused: the route reads storage, not the URL.
    await beforeLoad({} as never);
  } catch (thrown) {
    return thrown;
  }

  throw new Error("/new should throw a redirect");
};

const listedNetIds = async () => Object.keys(await listedNets());

describe("/new", () => {
  /**
   * Node supplies its own `localStorage` global that shadows the jsdom one and
   * carries no `setItem`, so the route cannot keep the address of its list of
   * nets in it. An in-memory store gives it one.
   */
  beforeEach(() => {
    vi.stubGlobal("localStorage", memoryLocalStorage());
  });
  afterEach(() => {
    forgetTabRepo();
    vi.unstubAllGlobals();
  });

  test("redirects to the new net's URL without adding a history entry", async () => {
    const thrown = await visit();

    expect(isRedirect(thrown)).toBe(true);
    expect(thrown).toMatchObject({
      options: {
        to: "/local/$netId",
        params: { netId: (await listedNetIds())[0] },
        replace: true,
      },
    });
  });

  test("throws the storage failure instead of redirecting to an unsaved net", async () => {
    const failure = new DOMException("Storage full", "QuotaExceededError");
    // The profile has its list of nets when the browser runs out of room.
    expect(await listedNetIds()).toEqual([]);
    refuseTabRepoWrites(failure);

    const thrown = await visit();

    expect(isRedirect(thrown)).toBe(false);
    expect(thrown).toMatchObject({ cause: failure });
    expect(await listedNetIds()).toEqual([]);
  });

  test("throws the storage failure when the browser keeps no list of nets", async () => {
    const failure = new DOMException("Storage unavailable", "SecurityError");
    localStorage.setItem = () => {
      throw failure;
    };

    expect(await visit()).toBe(failure);
  });

  test("saves one empty net for the editor to open", async () => {
    await visit();

    const netIds = await listedNetIds();

    expect(netIds).toHaveLength(1);
    expect(
      (await storedNet(netIds[0]!)).petriNetDefinition.places,
    ).toStrictEqual([]);
  });

  test("starts a separate net on each visit", async () => {
    await visit();
    await visit();

    expect(await listedNetIds()).toHaveLength(2);
  });
});
