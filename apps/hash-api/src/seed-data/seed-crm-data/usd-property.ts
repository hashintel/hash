import { extractBaseUrl } from "@blockprotocol/type-system";
import { queryDataTypes } from "@local/hash-graph-sdk/data-type";
import { currentTimeInstantTemporalAxes } from "@local/hash-isomorphic-utils/graph-queries";
import { systemDataTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";

import type {
  PropertyType,
  PropertyValueWithMetadata,
} from "@blockprotocol/type-system";
import type { GraphApi } from "@local/hash-graph-client";
import type { AuthenticationContext } from "@local/hash-graph-sdk/authentication-context";

export const getLatestUsdDataTypeId = async (
  graphApi: GraphApi,
  authentication: AuthenticationContext,
) => {
  const { dataTypes } = await queryDataTypes(graphApi, authentication, {
    filter: {
      all: [
        {
          equal: [
            { path: ["baseUrl"] },
            { parameter: systemDataTypes.usd.dataTypeBaseUrl },
          ],
        },
        { equal: [{ path: ["version"] }, { parameter: "latest" }] },
      ],
    },
    temporalAxes: currentTimeInstantTemporalAxes,
  });
  const [usd] = dataTypes;
  if (!usd) {
    throw new Error("Cannot seed CRM properties without the USD data type");
  }
  return usd.schema.$id;
};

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
