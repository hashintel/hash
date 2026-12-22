import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { getRoots } from "@blockprotocol/graph/stdlib";

import { useBlockProtocolQueryPropertyTypes } from "../../components/hooks/block-protocol-functions/ontology/use-block-protocol-query-property-types";

import type { PropertyTypesContextValues } from "../property-types-context";
import type { PropertyTypeRootType } from "@blockprotocol/graph";

export const usePropertyTypesContextValue = (params?: {
  includeArchived?: boolean;
  enabled?: boolean;
}) => {
  const { includeArchived = false, enabled = true } = params ?? {};

  const [propertyTypes, setPropertyTypes] = useState<
    PropertyTypesContextValues["propertyTypes"] | null
  >(null);
  const [error, setError] = useState<Error>();
  const latestRequest = useRef(0);
  const { queryPropertyTypes } = useBlockProtocolQueryPropertyTypes();

  const fetch = useCallback(async () => {
    const request = ++latestRequest.current;
    setError(undefined);
    try {
      const { data, errors } = await queryPropertyTypes({
        data: { includeArchived, latestOnly: false },
      });
      if (request !== latestRequest.current) {
        return;
      }
      if (!data) {
        throw new Error(
          errors?.[0]?.message ?? "Could not load property types",
        );
      }
      const entries = getRoots<PropertyTypeRootType>(data).map((type) => [
        type.schema.$id,
        type,
      ]);
      setPropertyTypes((previous) => ({
        ...previous,
        ...Object.fromEntries(entries),
      }));
    } catch (cause) {
      if (request === latestRequest.current) {
        setError(cause instanceof Error ? cause : new Error(String(cause)));
      }
      throw cause;
    }
  }, [queryPropertyTypes, includeArchived]);

  useEffect(() => {
    if (enabled) {
      void fetch().catch(() => {
        // The provider exposes the error to consumers.
      });
    }
  }, [fetch, enabled]);

  const result = useMemo(
    () => ({ refetch: fetch, error, propertyTypes }),
    [fetch, error, propertyTypes],
  );

  return result;
};
