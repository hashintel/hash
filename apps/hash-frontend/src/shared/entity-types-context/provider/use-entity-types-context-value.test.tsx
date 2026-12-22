// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { beforeEach, expect, test, vi } from "vitest";

import { useEntityTypesContextValue } from "./use-entity-types-context-value";

const state = vi.hoisted(() => ({
  queryEntityTypes: vi.fn(),
  checkEntityTypePermissions: vi.fn(),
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
