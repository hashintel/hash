import { afterEach, expect, test, vi } from "vitest";

import {
  documentIdFromInitialData,
  openRetainedPersonaBrowser,
  websiteHost,
} from "./website.ts";

import type { PersonaBrowserSession } from "../browser-turn.ts";
import type { Page } from "@playwright/test";

vi.mock("./website/portless-alias.ts", () => ({
  personaAliasName: () => "TEST.persona",
  registerPortlessAlias: async () => undefined,
}));
afterEach(() => vi.unstubAllGlobals());

const session: PersonaBrowserSession = {
  url: "https://panel.test/agents/petrinaut/conversation",
  actorKey: "TEST-owner",
  conversationId: "TEST-conversation",
  uid: "TEST-uid",
  initialData: {
    binding: {
      conversationId: "TEST-conversation",
      documentId: "TEST-document",
    },
  },
};

const storedNet = {
  id: "TEST-document",
  title: "Net",
  lastUpdated: "2026-10-08T00:00:00.000Z",
  sdcpn: {
    places: [],
    transitions: [],
    types: [],
    parameters: [],
    differentialEquations: [],
  },
};

const retainedPage = (documents: Record<string, unknown>) => {
  const visited: string[] = [];
  const page = {
    route: async () => {},
    unroute: async () => {},
    goto: async (url: string) => {
      visited.push(url);
      return null;
    },
    evaluate: async () => ({ actorKey: session.actorKey, documents }),
  };
  return { page: page as unknown as Page, visited };
};

test("reopens the route when the bound net is still stored", async () => {
  const { page, visited } = retainedPage({ "TEST-document": storedNet });

  await openRetainedPersonaBrowser(page, "https://panel.test", "/", session);

  expect(visited.at(-1)).toBe("https://panel.test/");
});

test("refuses to resume when the bound document is gone", async () => {
  const { page } = retainedPage({ "TEST-other": storedNet });

  await expect(
    openRetainedPersonaBrowser(page, "https://panel.test", "/", session),
  ).rejects.toThrow("Original browser document is missing");
});

test("refuses to resume when the bound entry is not a net", async () => {
  const { page } = retainedPage({ "TEST-document": { id: "TEST-document" } });

  await expect(
    openRetainedPersonaBrowser(page, "https://panel.test", "/", session),
  ).rejects.toThrow("Original browser document is not a net the website opens");
});

test("locates the bound Petrinaut document", () => {
  expect(
    documentIdFromInitialData({
      binding: {
        conversationId: "conversation",
        documentId: "document-bound",
      },
    }),
  ).toBe("document-bound");
  expect(documentIdFromInitialData({})).toBeUndefined();
});

test("a reload keeps the net the run changed and sets the interview length again", async () => {
  const stored = new Map<string, string>();
  vi.stubGlobal("localStorage", {
    getItem: (key: string) => stored.get(key) ?? null,
    setItem: (key: string, value: string) => stored.set(key, value),
  });
  // As in a browser, every document load runs the init scripts first.
  const initScripts: (() => void)[] = [];
  const loadDocument = async () => {
    for (const script of initScripts) script();
  };
  const page = {
    addInitScript: async (script: (value: unknown) => void, value: unknown) =>
      initScripts.push(() => script(value)),
    goto: loadDocument,
    reload: loadDocument,
    getByRole: () => ({ waitFor: async () => {}, click: async () => {} }),
  } as unknown as Page;
  const host = await websiteHost({ interviewLength: "quick" }).prepare({
    environment: {},
    run: "/TEST-run",
    signal: new AbortController().signal,
    report: () => {},
  });
  await host.open(page, {
    name: "TEST",
    initialNet: {
      title: "Starting net",
      sdcpn: storedNet.sdcpn,
      sourceSha256: "TEST-sha256",
    },
  });
  expect(stored.get("petrinaut-sdcpn")).toContain("Starting net");

  stored.set("petrinaut-sdcpn", "the net the run changed");
  stored.set("petrinaut-website:interview-budget", "deep");
  await host.reload(page);

  expect(stored.get("petrinaut-sdcpn")).toBe("the net the run changed");
  expect(stored.get("petrinaut-website:interview-budget")).toBe("quick");
});
