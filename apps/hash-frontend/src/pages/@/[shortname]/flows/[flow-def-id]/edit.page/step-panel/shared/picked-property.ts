import { useContext, useEffect, useMemo } from "react";

import {
  compareOntologyTypeVersions,
  validateBaseUrl,
} from "@blockprotocol/type-system";

import { PropertyTypesContext } from "../../../../../../../../shared/property-types-context";
import { hasOnlyKeys, isRecord } from "./condition-targets";

import type {
  BaseUrl,
  PropertyTypeWithMetadata,
} from "@blockprotocol/type-system";
import type { StepInputSource } from "@local/hash-isomorphic-utils/flows/types";

/** The base URL of the property an input that takes an entity property is given, if it's given one as a fixed value. */
export const getPickedProperty = (
  source: StepInputSource | undefined,
): BaseUrl | null => {
  if (
    source?.kind !== "constant" ||
    source.payload.kind !== "EntityProperty" ||
    !isRecord(source.payload.value) ||
    !hasOnlyKeys(source.payload.value, ["kind", "propertyTypeBaseUrl"])
  ) {
    return null;
  }

  const { kind, propertyTypeBaseUrl } = source.payload.value;

  return kind === "entityProperty" &&
    typeof propertyTypeBaseUrl === "string" &&
    validateBaseUrl(propertyTypeBaseUrl).type === "Ok"
    ? (propertyTypeBaseUrl as BaseUrl)
    : null;
};

/**
 * The title of the latest version of a property type (including archived ones a saved step may still name), or
 * `undefined` while types load or if there's no such type. Fetches property types only when `baseUrl` is non-null.
 */
export const usePropertyTitle = (baseUrl: BaseUrl | null) => {
  const context = useContext(PropertyTypesContext);
  const ensureFetched = context?.ensureFetched;
  const propertyTypes = context?.propertyTypes ?? null;

  useEffect(() => {
    if (baseUrl !== null) {
      ensureFetched?.();
    }
  }, [baseUrl, ensureFetched]);

  return useMemo(() => {
    if (baseUrl === null || !propertyTypes) {
      return undefined;
    }

    let latest: PropertyTypeWithMetadata | undefined;

    for (const propertyType of Object.values(propertyTypes)) {
      if (propertyType.metadata.recordId.baseUrl !== baseUrl) {
        continue;
      }

      if (
        !latest ||
        compareOntologyTypeVersions(
          propertyType.metadata.recordId.version,
          latest.metadata.recordId.version,
        ) > 0
      ) {
        latest = propertyType;
      }
    }

    return latest?.schema.title;
  }, [baseUrl, propertyTypes]);
};
