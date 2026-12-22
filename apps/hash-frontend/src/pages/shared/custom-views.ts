import { useQuery } from "@apollo/client";
import { useMemo } from "react";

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
import {
  layoutSchema,
  selectDefaultView,
  viewId,
  viewTargets,
} from "./custom-views/model";

import type {
  QueryCustomViewsQuery,
  QueryCustomViewsQueryVariables,
} from "../../graphql/api-types.gen";
import type { View, ViewTarget } from "./custom-views/model";
import type {
  ClosedMultiEntityType,
  EntityTypeWithMetadata,
} from "@blockprotocol/type-system";

export { ViewDashboard } from "./custom-views/view-dashboard";
export { ViewManager } from "./custom-views/view-manager";

export type CustomViews = {
  views: View[];
  defaultView?: View;
  editable: (ViewTarget & { exists: boolean; view?: View })[];
  loading: boolean;
  failed: boolean;
};

export const useCustomViews = ({
  type,
  closedType,
  fromType,
  readonly,
}: {
  type?: EntityTypeWithMetadata;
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
              {
                any: targets.map((target) => ({
                  all: [
                    {
                      equal: [{ path: ["webId"] }, { parameter: target.webId }],
                    },
                    {
                      equal: [
                        { path: ["uuid"] },
                        { parameter: viewId(target).entityUuid },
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

  return useMemo(() => {
    const response = data
      ? deserializeQueryEntitiesResponse(data.queryEntities)
      : undefined;
    const records = new Map(
      response?.entities.map((entity) => [entity.entityId, entity]),
    );
    const views: View[] = [];
    const editable: CustomViews["editable"] = [];
    for (const target of targets) {
      const { entityId } = viewId(target);
      const record = records.get(entityId);
      const name =
        record?.properties[blockProtocolPropertyTypes.name.propertyTypeBaseUrl];
      const layout = layoutSchema.safeParse(
        record?.properties[
          systemPropertyTypes.viewConfiguration.propertyTypeBaseUrl
        ],
      );
      let view: View | undefined;
      if (
        typeof name === "string" &&
        name.trim() &&
        layout.success &&
        (target.kind === "type"
          ? layout.data.lookup?.direction === "instances" &&
            layout.data.lookup.typeBaseUrl ===
              target.type.metadata.recordId.baseUrl
          : layout.data.lookup?.direction !== "instances" &&
            (layout.data.fields.length > 0 || layout.data.lookup))
      ) {
        view = {
          ...target,
          id: viewId(target).entityUuid,
          isDefault: true,
          name,
          layout: layout.data,
        };
        if (target.kind === (type ? "type" : "entity")) {
          views.push(view);
        }
      }
      if (
        !readonly &&
        !error &&
        response &&
        !isTypeArchived(target.type) &&
        entityTypePermissions?.[target.type.schema.$id]?.edit &&
        (!record || response.permissions?.[entityId]?.update)
      ) {
        editable.push({ ...target, exists: !!record, view });
      }
    }
    return {
      views,
      defaultView: selectDefaultView(views, fromType),
      editable,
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
};
