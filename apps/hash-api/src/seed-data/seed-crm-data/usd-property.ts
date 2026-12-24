import { extractBaseUrl } from "@blockprotocol/type-system";
import { systemDataTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";

import type {
  PropertyType,
  PropertyValueWithMetadata,
} from "@blockprotocol/type-system";

// A rerun can reuse CRM properties that still require an earlier version of USD.
export const usdProperty = (
  schema: PropertyType,
  amount: number,
): Record<string, PropertyValueWithMetadata> => {
  for (const option of schema.oneOf) {
    if (
      "$ref" in option &&
      extractBaseUrl(option.$ref) === systemDataTypes.usd.dataTypeBaseUrl
    ) {
      return {
        [extractBaseUrl(schema.$id)]: {
          value: amount,
          metadata: { dataTypeId: option.$ref },
        },
      };
    }
  }

  throw new Error(`CRM property type ${schema.$id} does not accept USD`);
};
