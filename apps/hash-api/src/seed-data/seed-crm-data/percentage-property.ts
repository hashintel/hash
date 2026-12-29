import { extractBaseUrl } from "@blockprotocol/type-system";
import { systemDataTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";

import type { PropertyType } from "@blockprotocol/type-system";

// A rerun can reuse CRM properties whose schemas still require Percentage v1.
export const getPercentageDataTypeId = (schema: PropertyType) => {
  for (const option of schema.oneOf) {
    if (
      "$ref" in option &&
      extractBaseUrl(option.$ref) === systemDataTypes.percentage.dataTypeBaseUrl
    ) {
      return option.$ref;
    }
  }
  throw new Error(`${schema.$id} does not accept Percentage`);
};
