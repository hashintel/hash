// @vitest-environment jsdom
/**
 * What the environment editor hands Brunch's composer for the signed-in
 * person: their `#` entity lookup, kept while that person and their scope
 * stay the same and replaced when they change, and none when nobody's session
 * binds Brunch.
 */
import { act, cleanup, render, waitFor } from "@testing-library/react";
import { createContext } from "react";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

import { ErrorTrackerContext } from "@hashintel/petrinaut";
import { createJsonDocHandle } from "@hashintel/petrinaut-core";

import { ProcessPetrinaut } from "./process-petrinaut";

import type { EntityId } from "@blockprotocol/type-system";
import type * as BrunchUi from "@hashintel/brunch-agent/ui";
import type { ErrorTracker } from "@hashintel/petrinaut";

const observed = vi.hoisted(() => ({
  sessions: [] as BrunchUi.BrunchProviderSession[],
}));

vi.mock("@hashintel/petrinaut", () => ({
  ErrorTrackerContext: createContext<ErrorTracker>({
    captureException: () => {},
  }),
  menuPlugin: { id: "menu" },
  Petrinaut: () => null,
}));

vi.mock("@hashintel/brunch-agent/ui", async () => {
  const { brunchProviderStandIn } =
    await import("./process-petrinaut/brunch-provider-stand-in");
  return {
    BrunchProvider: brunchProviderStandIn({
      useSession: (session) => {
        observed.sessions.push(session);
      },
    }),
    brunchPlugin: { id: "brunch" },
    hashPetrinautHostTools: [],
  };
});

vi.mock("./process-petrinaut/brunch-hash-graph-reads", () => ({
  useBrunchHashGraphReadTools: () => [],
}));

vi.mock("./process-petrinaut/top-bar-plugin", () => ({
  topBarPlugin: { id: "top-bar" },
}));

const deployment = vi.hoisted((): { accountId: string; signedIn: boolean } => ({
  accountId: "alice-account",
  signedIn: true,
}));

vi.mock("../../../../../lib/public-env", () => ({
  brunchAgentOrigin: "https://brunch.test",
}));

vi.mock("../../../../shared/auth-info-context", () => ({
  useAuthInfo: () => ({
    authenticatedUser: deployment.signedIn
      ? { accountId: deployment.accountId, accountSignupComplete: true }
      : undefined,
  }),
}));

/**
 * The page's `#` lookup, one per signed-in account, as the real hook keeps
 * one per account and webs (pinned by its own tests); `null` when nobody is
 * signed in.
 */
const lookups = vi.hoisted(
  () => new Map<string, (query: string, signal: AbortSignal) => Promise<[]>>(),
);
vi.mock("./process-petrinaut/brunch-hash-entity-lookup", () => ({
  useBrunchHashEntityLookup: () => {
    if (!deployment.signedIn) {
      return null;
    }
    const lookup =
      lookups.get(deployment.accountId) ?? (() => Promise.resolve([]));
    lookups.set(deployment.accountId, lookup);
    return lookup;
  },
}));

const handle = createJsonDocHandle({
  initial: {
    places: [],
    transitions: [],
    types: [],
    differentialEquations: [],
    parameters: [],
  },
});

const conversationPointer = {
  conversationId: null,
  start: () => {},
  replace: () => {},
};

const hostSave: BrunchUi.BrunchHostSave = {
  read: () => ({ title: "Net", lastSavedTime: null, refusal: null }),
  save: () => Promise.reject(new Error("These tests never save")),
};

const fetchMock = vi.fn<typeof fetch>((input) =>
  Promise.resolve(
    (input instanceof Request ? input.url : input.toString()).endsWith(
      "/identity",
    )
      ? Response.json({ actorKey: `hash:${deployment.accountId}` })
      : Response.json({}),
  ),
);

beforeEach(() => {
  observed.sessions.length = 0;
  lookups.clear();
  deployment.accountId = "alice-account";
  deployment.signedIn = true;
  fetchMock.mockClear();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const renderEditor = () => {
  const element = (title: string) => (
    <ErrorTrackerContext value={{ captureException: () => {} }}>
      <ProcessPetrinaut
        handle={handle}
        entityId={"web~net" as EntityId}
        conversationPointer={conversationPointer}
        readTitle={() => title}
        hostSave={hostSave}
        versionLoad={undefined}
        readonly={false}
        setTitle={() => {}}
        title={title}
      />
    </ErrorTrackerContext>
  );
  const view = render(element("Net"));
  return { rerender: (title: string) => view.rerender(element(title)) };
};

const lastSession = () => observed.sessions.at(-1);

test("a signed-in session binds the person's # lookup", async () => {
  renderEditor();
  await waitFor(() => expect(lastSession()).toBeDefined());

  expect(lastSession()?.lookupEntities).toBe(lookups.get("alice-account"));
});

test("the lookup keeps its identity across the page's renders", async () => {
  const { rerender } = renderEditor();
  await waitFor(() => expect(lastSession()).toBeDefined());
  const first = lastSession();
  const count = observed.sessions.length;

  rerender("Renamed net");
  rerender("Renamed again");

  expect(observed.sessions.length).toBeGreaterThan(count);
  for (const session of observed.sessions.slice(count - 1)) {
    expect(session.lookupEntities).toBe(first?.lookupEntities);
  }
});

test("another signed-in account gets a lookup of its own", async () => {
  const { rerender } = renderEditor();
  await waitFor(() => expect(lastSession()).toBeDefined());
  const alice = lastSession();

  deployment.accountId = "bob-account";
  rerender("Net");
  await waitFor(() => expect(lastSession()?.actorKey).toBe("hash:bob-account"));

  const bob = lastSession();
  expect(bob?.lookupEntities).toBe(lookups.get("bob-account"));
  expect(bob?.lookupEntities).not.toBe(alice?.lookupEntities);
});

test("without a signed-in session Brunch gets no session, so no lookup is bound", async () => {
  deployment.signedIn = false;
  renderEditor();
  await act(async () => {
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
  });

  expect(fetchMock).not.toHaveBeenCalled();
  expect(observed.sessions).toHaveLength(0);
});
