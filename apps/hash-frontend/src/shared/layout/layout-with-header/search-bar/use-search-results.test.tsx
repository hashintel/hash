// @vitest-environment jsdom
import { MockedProvider } from "@apollo/client/testing";
import { cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { queryEntitiesQuery } from "../../../../graphql/queries/knowledge/entity.queries";
import { entityRequest } from "./results";
import { useSearchResults } from "./use-search-results";

import type { PropsWithChildren } from "react";

const catalogues = vi.hoisted(() => ({ entityTypes: false, dataTypes: false }));

vi.mock("../../../../components/hooks/use-get-owner-for-entity", () => ({
  useGetOwnerForEntity: () => () => ({ shortname: "alice" }),
}));
vi.mock("../../../../pages/shared/data-types-context", () => ({
  useDataTypesContext: () => ({ loading: catalogues.dataTypes }),
}));
vi.mock("../../../property-types-context", () => ({
  usePropertyTypes: () => ({ propertyTypes: {} }),
}));
vi.mock("../../../entity-types-context/hooks", () => ({
  useLatestEntityTypesOptional: () => ({
    loading: catalogues.entityTypes,
    latestEntityTypes: [
      {
        schema: {
          kind: "entityType",
          title: "Airport",
          $id: "https://example.com/@alice/types/entity-type/airport/v/1",
        },
      },
    ],
  }),
}));

const request = {
  query: queryEntitiesQuery,
  variables: { request: entityRequest("air") },
};

describe("global search results", () => {
  afterEach(() => {
    cleanup();
    catalogues.entityTypes = false;
    catalogues.dataTypes = false;
  });

  it.each(["entityTypes", "dataTypes"] as const)(
    "waits for %s after the entity query settles",
    async (catalogue) => {
      catalogues[catalogue] = true;
      const { result, rerender } = renderHook(() => useSearchResults("air"), {
        wrapper: ({ children }: PropsWithChildren) => (
          <MockedProvider mocks={[{ request, error: new Error("Offline") }]}>
            {children}
          </MockedProvider>
        ),
      });
      await waitFor(() =>
        expect(result.current.error).toBe("Couldn’t search entities."),
      );
      expect(result.current.loading).toBe(true);
      expect(result.current.results).toEqual([]);
      catalogues[catalogue] = false;
      rerender();
      expect(result.current.loading).toBe(false);
      expect(result.current.results[0]?.title).toBe("Airport");
    },
  );

  it("waits for entity matches before highlighting a type and clears old matches on input", async () => {
    const { result, rerender } = renderHook(
      (term: string) => useSearchResults(term),
      {
        initialProps: "air",
        wrapper: ({ children }: PropsWithChildren) => (
          <MockedProvider
            mocks={[
              {
                request,
                delay: 10,
                result: { data: { queryEntities: { entities: [] } } },
              },
            ]}
          >
            {children}
          </MockedProvider>
        ),
      },
    );
    expect(result.current.loading).toBe(true);
    expect(result.current.results).toEqual([]);
    await waitFor(() =>
      expect(result.current.results[0]?.title).toBe("Airport"),
    );
    expect(result.current.error).toBeUndefined();
    rerender("another query");
    expect(result.current.results).toEqual([]);
    rerender("");
    expect(result.current.results).toEqual([]);
  });

  it("still offers matching types when the entity query fails", async () => {
    const { result } = renderHook(() => useSearchResults("air"), {
      wrapper: ({ children }: PropsWithChildren) => (
        <MockedProvider mocks={[{ request, error: new Error("Offline") }]}>
          {children}
        </MockedProvider>
      ),
    });
    await waitFor(() =>
      expect(result.current.error).toBe("Couldn’t search entities."),
    );
    expect(result.current.results[0]?.title).toBe("Airport");
  });
});
