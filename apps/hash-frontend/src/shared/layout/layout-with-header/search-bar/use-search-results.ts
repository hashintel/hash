import { useQuery } from "@apollo/client";
import { useDebouncedValue } from "@mantine/hooks";
import { useMemo } from "react";

import { useGetOwnerForEntity } from "../../../../components/hooks/use-get-owner-for-entity";
import { queryEntitiesQuery } from "../../../../graphql/queries/knowledge/entity.queries";
import { useDataTypesContext } from "../../../../pages/shared/data-types-context";
import { useLatestEntityTypesOptional } from "../../../entity-types-context/hooks";
import { isTypeArchived } from "../../../is-archived";
import { usePropertyTypes } from "../../../property-types-context";
import {
  entityRequest,
  entityResults,
  rankResults,
  typeResult,
} from "./results";

import type {
  QueryEntitiesQuery,
  QueryEntitiesQueryVariables,
} from "../../../../graphql/api-types.gen";

export const useSearchResults = (term: string) => {
  const [query] = useDebouncedValue(term, 200);
  const {
    latestEntityTypes,
    isSpecialEntityTypeLookup,
    loading: typesLoading,
  } = useLatestEntityTypesOptional();
  const {
    latestDataTypes,
    loading: dataTypesLoading,
    error: dataError,
  } = useDataTypesContext();
  const { propertyTypes } = usePropertyTypes({ latestOnly: true });
  const owner = useGetOwnerForEntity();
  const types = useMemo(
    () => [
      ...(latestEntityTypes ?? []).map((type) =>
        typeResult(
          type.schema,
          isSpecialEntityTypeLookup?.[type.schema.$id]?.isLink,
        ),
      ),
      ...Object.values(latestDataTypes ?? {})
        .filter((type) => !isTypeArchived(type))
        .map((type) => typeResult(type.schema)),
      ...Object.values(propertyTypes ?? {}).map((type) =>
        typeResult(type.schema),
      ),
    ],
    [
      latestEntityTypes,
      isSpecialEntityTypeLookup,
      latestDataTypes,
      propertyTypes,
    ],
  );

  const waiting = term !== query;
  const request = useMemo(() => entityRequest(query), [query]);
  const { data, error, loading } = useQuery<
    QueryEntitiesQuery,
    QueryEntitiesQueryVariables
  >(queryEntitiesQuery, {
    variables: { request },
    skip: !query || waiting,
    fetchPolicy: "no-cache",
  });
  const results = useMemo(() => {
    // Autocomplete preserves the highlighted option when a list grows. Combine
    // the matches before highlighting so Enter opens the highest-ranked one.
    if (!term || waiting || loading) {
      return [];
    }
    const entities =
      data && !error
        ? entityResults(data, (entityId) => owner({ entityId }).shortname)
        : [];
    return rankResults(query, entities, types);
  }, [term, waiting, data, loading, error, query, types, owner]);

  return {
    results,
    loading: waiting || loading || typesLoading || dataTypesLoading,
    error: waiting
      ? undefined
      : error
        ? "Couldn’t search entities."
        : dataError
          ? "Couldn’t search data types."
          : undefined,
  };
};
