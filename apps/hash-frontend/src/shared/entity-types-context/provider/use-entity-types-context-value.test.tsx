// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

import { useEntityTypesContextValue } from "./use-entity-types-context-value";

const state = vi.hoisted(() => ({
  queryEntityTypes: vi.fn(),
  checkEntityTypePermissions: vi.fn(),
}));

vi.mock("@blockprotocol/graph/stdlib", () => ({
  getEntityTypes: () => [
    { schema: { $id: "https://example.com/types/entity-type/example/v/1" } },
  ],
}));

vi.mock("@apollo/client", () => ({
  useLazyQuery: () => [state.checkEntityTypePermissions],
}));
vi.mock(
  "../../../components/hooks/block-protocol-functions/ontology/use-block-protocol-query-entity-types",
  () => ({
    useBlockProtocolQueryEntityTypes: () => ({
      queryEntityTypes: state.queryEntityTypes,
    }),
  }),
);
vi.mock("../../../graphql/queries/ontology/entity-type.queries", () => ({
  checkUserPermissionsOnEntityTypesQuery: {},
}));

const createDeferred = <T,>() => {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });

  return { promise, resolve, reject };
};

beforeEach(() => {
  vi.resetAllMocks();
});

test("stops loading when the types cannot be loaded", async () => {
  state.queryEntityTypes.mockRejectedValue(new Error("Network error"));
  const { result } = renderHook(() => useEntityTypesContextValue());
  expect(result.current.loading).toBe(true);

  await act(async () => {
    await expect(result.current.refetch()).rejects.toThrow("Network error");
  });

  expect(result.current).toMatchObject({
    entityTypes: null,
    loading: false,
    error: new Error("Network error"),
  });
});

test("keeps loading while a newer request replaces one which failed", async () => {
  const firstResponse = createDeferred<{ data: undefined }>();
  const secondResponse = createDeferred<{ data: undefined }>();
  state.queryEntityTypes
    .mockReturnValueOnce(firstResponse.promise)
    .mockReturnValueOnce(secondResponse.promise);

  const { result } = renderHook(() => useEntityTypesContextValue());

  let firstOutcome!: Promise<unknown>;
  let secondRequest!: Promise<void>;
  act(() => {
    firstOutcome = result.current.refetch().catch((error: unknown) => error);
    secondRequest = result.current.refetch();
  });

  await act(async () => {
    firstResponse.reject(new Error("Network error"));
    await firstOutcome;
  });
  expect(result.current.loading).toBe(true);

  await act(async () => {
    secondResponse.resolve({ data: undefined });
    await secondRequest;
  });
  expect(result.current).toMatchObject({ entityTypes: [], loading: false });
});

test("keeps permission checks pending after the type list arrives and settles on failure", async () => {
  const permissions = createDeferred<unknown>();
  state.queryEntityTypes.mockResolvedValue({ data: {} });
  state.checkEntityTypePermissions.mockReturnValueOnce(permissions.promise);
  const { result } = renderHook(() => useEntityTypesContextValue());
  await act(async () => result.current.refetch());
  expect(result.current.loading).toBe(false);
  expect(result.current.entityTypePermissionsLoading).toBe(true);
  await act(async () => {
    permissions.reject(new Error("Permissions unavailable"));
    await permissions.promise.catch(() => undefined);
  });
  expect(result.current.entityTypePermissionsLoading).toBe(false);
  expect(result.current.entityTypePermissions).toBeNull();
});
