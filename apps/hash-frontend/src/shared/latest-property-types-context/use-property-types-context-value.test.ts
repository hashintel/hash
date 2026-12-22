// @vitest-environment jsdom

import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";

import { usePropertyTypesContextValue } from "./use-property-types-context-value";

const queryPropertyTypes = vi.hoisted(() => vi.fn());
vi.mock(
  "../../components/hooks/block-protocol-functions/ontology/use-block-protocol-query-property-types",
  () => ({
    useBlockProtocolQueryPropertyTypes: () => ({ queryPropertyTypes }),
  }),
);
vi.mock("@blockprotocol/graph/stdlib", () => ({ getRoots: () => [] }));

it("exposes a missing property catalogue and clears the failure on retry", async () => {
  queryPropertyTypes
    .mockResolvedValueOnce({ errors: [{ message: "Unavailable" }] })
    .mockResolvedValueOnce({ data: {} });
  const { result } = renderHook(() => usePropertyTypesContextValue());
  await waitFor(() =>
    expect(result.current.error?.message).toBe("Unavailable"),
  );
  expect(result.current.propertyTypes).toBeNull();
  await act(() => result.current.refetch());
  expect(result.current.error).toBeUndefined();
  expect(result.current.propertyTypes).toEqual({});
});
