// @vitest-environment jsdom

import {
  ApolloClient,
  ApolloLink,
  InMemoryCache,
  Observable,
} from "@apollo/client";
import { renderHook } from "@testing-library/react";
import { expect, test, vi } from "vitest";

import { queryEntitiesQuery } from "../../../../../../graphql/queries/knowledge/entity.queries";
import { useBrunchHashEntityLookup } from "./brunch-hash-entity-lookup";

const apollo = vi.hoisted(() => ({
  query: vi.fn<(options: unknown) => Promise<unknown>>(),
}));

/** A real Apollo client a test gives the page instead of the stub above. */
const page = vi.hoisted((): { client?: unknown } => ({}));

vi.mock("@apollo/client", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  useApolloClient: () => page.client ?? apollo,
}));

/** The page's signed-in user, as much of it as the lookup uses. */
type LookupUser = {
  accountId: string;
  accountSignupComplete: boolean;
  memberOf: { org: { webId: string } }[];
};

const auth = vi.hoisted((): { authenticatedUser?: LookupUser } => ({}));

vi.mock("../../../../../shared/auth-info-context", () => ({
  useAuthInfo: () => auth,
}));

const userWith = (
  accountId: string,
  orgWebIds: string[],
  accountSignupComplete = true,
): LookupUser => ({
  accountId,
  accountSignupComplete,
  memberOf: orgWebIds.map((webId) => ({ org: { webId } })),
});

const renderLookup = (user: LookupUser | undefined) => {
  auth.authenticatedUser = user;
  const rendered = renderHook(() => useBrunchHashEntityLookup());
  return {
    ...rendered,
    signIn: (next: LookupUser | undefined) => {
      auth.authenticatedUser = next;
      rendered.rerender();
    },
  };
};

const emptyAnswer = {
  data: { queryEntities: { entities: [], closedMultiEntityTypes: {} } },
};

/** The web ids the lookup's last request was scoped to. */
const lastScope = () => {
  const options = apollo.query.mock.lastCall?.[0] as {
    variables: {
      request: {
        filter: {
          all: [{ any: { equal: [unknown, { parameter: string }] }[] }];
        };
      };
    };
  };
  return options.variables.request.filter.all[0].any.map(
    ({ equal }) => equal[1].parameter,
  );
};

test("the lookup asks the page's Apollo client for the graph's entities now, in the user's own web and each org web they belong to, cancelled through the given signal", async () => {
  apollo.query.mockResolvedValue(emptyAnswer);
  const { result } = renderLookup(userWith("alice-web", ["example-web"]));
  const signal = new AbortController().signal;

  await expect(result.current?.("Qu", signal)).resolves.toEqual([]);
  expect(apollo.query).toHaveBeenLastCalledWith(
    expect.objectContaining({
      query: queryEntitiesQuery,
      fetchPolicy: "no-cache",
      context: { queryDeduplication: false, fetchOptions: { signal } },
    }),
  );
  expect(lastScope()).toEqual(["alice-web", "example-web"]);
});

test("the lookup keeps its identity while the user is refetched with the same webs, and is replaced when their webs or the user change", async () => {
  apollo.query.mockResolvedValue(emptyAnswer);
  const { result, signIn } = renderLookup(
    userWith("alice-web", ["example-web"]),
  );
  const first = result.current;

  signIn(userWith("alice-web", ["example-web"]));
  expect(result.current).toBe(first);

  signIn(userWith("alice-web", []));
  expect(result.current).not.toBe(first);
  await result.current?.("Qu", new AbortController().signal);
  expect(lastScope()).toEqual(["alice-web"]);

  signIn(userWith("bob-web", []));
  await result.current?.("Qu", new AbortController().signal);
  expect(lastScope()).toEqual(["bob-web"]);
});

test("there is no lookup while nobody with a completed signup is signed in", () => {
  const { result, signIn } = renderLookup(undefined);
  expect(result.current).toBeNull();
  signIn(userWith("alice-web", [], false));
  expect(result.current).toBeNull();
});

test("two identical lookups are separate requests, so cancelling one leaves the other's answer, and neither is cached", async () => {
  /** Each request the link received, answered when the test says so. */
  const requests: { signal: AbortSignal; answer: () => void }[] = [];
  const cache = new InMemoryCache();
  page.client = new ApolloClient({
    cache,
    link: new ApolloLink(
      (operation) =>
        new Observable((observer) => {
          const { signal } = operation.getContext().fetchOptions as {
            signal: AbortSignal;
          };
          signal.addEventListener("abort", () => observer.error(signal.reason));
          requests.push({
            signal,
            answer: () => {
              observer.next(emptyAnswer);
              observer.complete();
            },
          });
        }),
    ),
  });
  try {
    const { result } = renderLookup(userWith("alice-web", []));
    const first = new AbortController();
    const second = new AbortController();
    const firstLookup = result.current?.("Qu", first.signal);
    const secondLookup = result.current?.("Qu", second.signal);

    // Let the client hand both queries to its link.
    await new Promise((resolve) => {
      setTimeout(resolve, 0);
    });
    expect(requests.map(({ signal }) => signal)).toEqual([
      first.signal,
      second.signal,
    ]);
    first.abort();
    requests[1]?.answer();
    await expect(firstLookup).rejects.toThrow();
    await expect(secondLookup).resolves.toEqual([]);
    // Neither lookup leaves its answer behind in the page's cache.
    expect(cache.extract()).toEqual({});
  } finally {
    page.client = undefined;
  }
});
