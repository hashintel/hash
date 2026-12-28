import type { EntityQuerySortingRecord } from "@local/hash-graph-client";

/** Limit the roots before resolving their links, while leaving full list queries unchanged. */
export const recentEntities = (
  limit: number | undefined,
  by:
    | "createdAtDecisionTime"
    | "editionCreatedAtDecisionTime" = "editionCreatedAtDecisionTime",
) =>
  limit === undefined
    ? {}
    : {
        limit,
        sortingPaths: [
          { path: [by], ordering: "descending", nulls: "last" },
        ] satisfies EntityQuerySortingRecord[],
      };
