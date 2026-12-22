import { useQuery } from "@apollo/client";
import { useMemo } from "react";

import { extractWebIdFromEntityId } from "@blockprotocol/type-system";
import { deserializeQueryEntitiesResponse } from "@local/hash-graph-sdk/entity";
import { currentTimeInstantTemporalAxes } from "@local/hash-isomorphic-utils/graph-queries";
import {
  blockProtocolPropertyTypes,
  systemEntityTypes,
  systemPropertyTypes,
} from "@local/hash-isomorphic-utils/ontology-type-ids";

import { queryCustomViewsQuery } from "../../graphql/queries/knowledge/entity.queries";
import { useEntityTypesContextRequired } from "../../shared/entity-types-context/hooks/use-entity-types-context-required";
import { isTypeArchived } from "../../shared/is-archived";
import { readViews } from "./custom-views/collection";
import {
  selectDefaultView,
  viewScope,
  viewTargets,
} from "./custom-views/model";
import { useViewEditor } from "./custom-views/use-view-editor";

import type {
  QueryCustomViewsQuery,
  QueryCustomViewsQueryVariables,
} from "../../graphql/api-types.gen";
import type { ViewGroup } from "./custom-views/collection";
import type { View } from "./custom-views/model";
import type {
  ClosedMultiEntityType,
  EntityTypeWithMetadata,
} from "@blockprotocol/type-system";

export { resolveView } from "./custom-views/collection";
export { EditingDashboard } from "./custom-views/editing-dashboard";
export { ViewContextBar } from "./custom-views/view-context-bar";
export { ViewDashboard } from "./custom-views/view-dashboard";
export { ViewManager } from "./custom-views/view-manager";
export { ViewStatus } from "./custom-views/view-status";

export type CustomViews = ReturnType<typeof useViewEditor> & {
  views: View[];
  defaultView?: View;
  groups: ViewGroup[];
  isCurrent: (group: ViewGroup) => Promise<boolean>;
  loading: boolean;
  failed: boolean;
};

const configurationUrl =
  systemPropertyTypes.viewConfiguration.propertyTypeBaseUrl;
const scopeUrl = systemPropertyTypes.scopeKey.propertyTypeBaseUrl;

const recordsByScope = (data?: QueryCustomViewsQuery) => {
  const response = data
    ? deserializeQueryEntitiesResponse(data.queryEntities)
    : undefined;
  const records = new Map<
    string,
    NonNullable<typeof response>["entities"][number]
  >();
  for (const entity of response?.entities ?? []) {
    const ids = entity.metadata.entityTypeIds;
    if (
      ids.length !== 1 ||
      ids[0] !== systemEntityTypes.customView.entityTypeId ||
      entity.metadata.archived
    ) {
      continue;
    }
    const config = entity.properties[configurationUrl];
    if (config && typeof config === "object" && scopeUrl in config) {
      const scope = (config as Record<string, unknown>)[scopeUrl];
      if (typeof scope === "string") {
        records.set(
          `${extractWebIdFromEntityId(entity.entityId)}/${scope}`,
          entity,
        );
      }
    }
  }
  return { records, permissions: response?.permissions };
};

export const useCustomViews = ({
  type,
  isInSlide,
  slideTab,
  closedType,
  fromType,
  readonly,
}: {
  type?: EntityTypeWithMetadata;
  isInSlide: boolean;
  slideTab?: string;
  closedType?: ClosedMultiEntityType;
  fromType?: string;
  readonly?: boolean;
}): CustomViews => {
  const { entityTypes, entityTypeParentIds, entityTypePermissions, loading } =
    useEntityTypesContextRequired();
  const targets = useMemo(
    () =>
      viewTargets({
        type,
        closedType,
        entityTypes: entityTypes ?? [],
        parentIds: entityTypeParentIds ?? {},
      }),
    [type, closedType, entityTypes, entityTypeParentIds],
  );

  const {
    data,
    loading: fetching,
    refetch,
    error,
  } = useQuery<QueryCustomViewsQuery, QueryCustomViewsQueryVariables>(
    queryCustomViewsQuery,
    {
      skip: !targets.length,
      fetchPolicy: "cache-and-network",
      variables: {
        request: {
          filter: {
            all: [
              {
                equal: [
                  { path: ["type", "versionedUrl"] },
                  { parameter: systemEntityTypes.customView.entityTypeId },
                ],
              },
              { equal: [{ path: ["archived"] }, { parameter: false }] },
              {
                any: targets.map((target) => ({
                  all: [
                    {
                      equal: [{ path: ["webId"] }, { parameter: target.webId }],
                    },
                    {
                      equal: [
                        { path: ["properties", configurationUrl, scopeUrl] },
                        { parameter: viewScope(target) },
                      ],
                    },
                  ],
                })),
              },
            ],
          },
          includeDrafts: false,
          includePermissions: true,
          temporalAxes: currentTimeInstantTemporalAxes,
        },
      },
    },
  );

  const stored = useMemo(() => {
    const { records, permissions } = recordsByScope(data);
    const views: View[] = [];
    const groups: ViewGroup[] = [];
    for (const target of targets) {
      const record = records.get(`${target.webId}/${viewScope(target)}`);
      const name =
        record?.properties[blockProtocolPropertyTypes.name.propertyTypeBaseUrl];
      const items = readViews(
        target,
        name,
        record?.properties[
          systemPropertyTypes.viewConfiguration.propertyTypeBaseUrl
        ],
      );
      const editable = !!(
        !readonly &&
        !error &&
        data &&
        !isTypeArchived(target.type) &&
        entityTypePermissions?.[target.type.schema.$id]?.edit &&
        (!record || permissions?.[record.entityId]?.update)
      );
      const visible = target.kind === (type ? "type" : "entity");
      if (visible) {
        views.push(...items);
      }
      if (editable || (visible && items.length)) {
        groups.push({
          ...target,
          entityId: record?.entityId,
          editionId: record?.metadata.recordId.editionId,
          views: items,
          editable,
        });
      }
    }
    return {
      views,
      defaultView: selectDefaultView(views, fromType),
      groups,
      loading: (!!closedType && loading && !entityTypes) || (fetching && !data),
      failed: !!error,
    };
  }, [
    data,
    targets,
    type,
    closedType,
    loading,
    entityTypes,
    error,
    fetching,
    fromType,
    readonly,
    entityTypePermissions,
  ]);
  // Views in the same group share a graph record. Check for intervening edits before replacing it.
  const isCurrent = async (group: ViewGroup) => {
    const latest = await refetch();
    const record = recordsByScope(latest.data).records.get(
      `${group.webId}/${viewScope(group)}`,
    );
    return (
      record?.entityId === group.entityId &&
      record?.metadata.recordId.editionId === group.editionId
    );
  };
  const editing = useViewEditor(
    stored.groups,
    isInSlide,
    fetching || stored.loading,
    slideTab,
  );
  return { ...stored, ...editing, isCurrent };
};
