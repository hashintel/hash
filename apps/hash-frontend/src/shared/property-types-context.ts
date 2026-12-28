import { createContext, useContext, useEffect, useMemo } from "react";

import { compareOntologyTypeVersions } from "@blockprotocol/type-system";

import { isTypeArchived } from "./is-archived";

import type {
  BaseUrl,
  PropertyTypeWithMetadata,
  VersionedUrl,
} from "@blockprotocol/type-system";

export type PropertyTypesContextValues = {
  propertyTypes: Record<VersionedUrl, PropertyTypeWithMetadata> | null;
  error?: Error;
  ensureFetched: () => void;
  refetch: () => Promise<void>;
};

export const PropertyTypesContext =
  createContext<null | PropertyTypesContextValues>(null);

export const usePropertyTypes = (params?: {
  includeArchived?: boolean;
  latestOnly?: boolean;
}) => {
  const { includeArchived = false, latestOnly = false } = params ?? {};
  const propertyTypesContext = useContext(PropertyTypesContext);

  if (!propertyTypesContext) {
    throw new Error("Context missing");
  }

  const { ensureFetched } = propertyTypesContext;
  useEffect(() => {
    ensureFetched();
  }, [ensureFetched]);

  return useMemo(() => {
    const filteredPropertyTypeVersionsByBaseUrl: Record<
      BaseUrl,
      PropertyTypeWithMetadata[]
    > = {};
    for (const propertyType of Object.values(
      propertyTypesContext.propertyTypes ?? [],
    )) {
      if (!includeArchived && isTypeArchived(propertyType)) {
        continue;
      }

      const {
        metadata: {
          recordId: { baseUrl, version },
        },
      } = propertyType;

      if (latestOnly) {
        const firstVersionHeld =
          filteredPropertyTypeVersionsByBaseUrl[baseUrl]?.[0];
        if (
          firstVersionHeld &&
          compareOntologyTypeVersions(
            firstVersionHeld.metadata.recordId.version,
            version,
          ) > 0
        ) {
          continue;
        }
        filteredPropertyTypeVersionsByBaseUrl[baseUrl] = [propertyType];
      } else {
        filteredPropertyTypeVersionsByBaseUrl[baseUrl] ??= [];
        filteredPropertyTypeVersionsByBaseUrl[baseUrl].push(propertyType);
      }
    }

    const propertyTypes: PropertyTypesContextValues["propertyTypes"] = {};
    for (const propertyTypeVersions of Object.values(
      filteredPropertyTypeVersionsByBaseUrl,
    )) {
      for (const propertyType of propertyTypeVersions) {
        propertyTypes[propertyType.schema.$id] = propertyType;
      }
    }

    return {
      ...propertyTypesContext,
      propertyTypes: propertyTypesContext.propertyTypes ? propertyTypes : null,
    };
  }, [propertyTypesContext, includeArchived, latestOnly]);
};

export const useRefetchPropertyTypes = () => {
  return usePropertyTypes().refetch;
};
