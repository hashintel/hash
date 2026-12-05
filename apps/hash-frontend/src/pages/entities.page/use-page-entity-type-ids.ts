import { useMemo } from "react";

import { atLeastOne, extractBaseUrl } from "@blockprotocol/type-system";
import { systemEntityTypes } from "@local/hash-isomorphic-utils/ontology-type-ids";

import { useEntityTypesContextRequired } from "../../shared/entity-types-context/hooks/use-entity-types-context-required";
import { useEnabledPageKinds } from "../shared/use-enabled-page-kinds";

import type { VersionedUrl } from "@blockprotocol/type-system";

/**
 * The entity types listed on /pages: every version of the type behind each
 * kind of page the user can use.
 */
export const usePageEntityTypeIds = (): {
  loading: boolean;
  /** The types could not be loaded; `refetch` tries again. */
  error: boolean;
  refetch: () => Promise<void>;
  /**
   * Not set while the types or the instance settings are loading, when the
   * types could not be loaded, or when no kind of page is usable.
   */
  pageEntityTypeIds?: [VersionedUrl, ...VersionedUrl[]];
} => {
  const { entityTypes, loading, refetch } = useEntityTypesContextRequired();
  const enabledPageKinds = useEnabledPageKinds();

  const pageEntityTypeIds = useMemo(() => {
    // Listing before the settings arrive would query without block pages and
    // then re-query with them.
    if (enabledPageKinds.loading) {
      return undefined;
    }

    const enabledBaseUrls = [
      ...(enabledPageKinds.blockPages
        ? [systemEntityTypes.page.entityTypeBaseUrl]
        : []),
      ...(enabledPageKinds.dashboards
        ? [systemEntityTypes.dashboard.entityTypeBaseUrl]
        : []),
    ];

    return atLeastOne(
      (entityTypes ?? [])
        .map(({ schema }) => schema.$id)
        .filter((entityTypeId) =>
          enabledBaseUrls.includes(extractBaseUrl(entityTypeId)),
        ),
    );
  }, [entityTypes, enabledPageKinds]);

  return {
    loading: (entityTypes === null && loading) || enabledPageKinds.loading,
    error: entityTypes === null && !loading,
    refetch,
    pageEntityTypeIds,
  };
};
