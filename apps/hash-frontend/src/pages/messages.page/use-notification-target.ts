import { useMemo } from "react";

import {
  extractEntityUuidFromEntityId,
  extractWebIdFromEntityId,
} from "@blockprotocol/type-system";
import { generateEntityPath } from "@local/hash-isomorphic-utils/frontend-paths";

import { useUserOrOrgShortnameByWebId } from "../../components/hooks/use-user-or-org-shortname-by-owned-by-id";
import { constructPageRelativeUrl } from "../../lib/routes";
import { getOpportunityStatusMentionHref } from "./notifications-table/opportunity-status-mention";

import type { Notification } from "./notifications-with-links-context";

export const useNotificationTarget = (notification: Notification) => {
  const webId = useMemo(
    () =>
      extractWebIdFromEntityId(
        notification.occurredInEntity.metadata.recordId.entityId,
      ),
    [notification],
  );

  const { shortname: entityOwningShortname } = useUserOrOrgShortnameByWebId({
    webId,
  });

  return useMemo(() => {
    if (
      notification.kind === "opportunity-status-mention" ||
      notification.kind === "opportunity-status-participation"
    ) {
      return getOpportunityStatusMentionHref(notification.occurredInEntity);
    }

    if (!entityOwningShortname) {
      return undefined;
    }

    if (
      notification.kind === "graph-change" ||
      notification.kind === "entity-mention"
    ) {
      return generateEntityPath({
        entityId: notification.occurredInEntity.metadata.recordId.entityId,
        includeDraftId: true,
        shortname: entityOwningShortname,
      });
    }

    const { occurredInBlock } = notification;

    /** @todo: append query param if the mention was in a comment */
    return constructPageRelativeUrl({
      workspaceShortname: entityOwningShortname,
      pageEntityUuid: extractEntityUuidFromEntityId(
        notification.occurredInEntity.metadata.recordId.entityId,
      ),
      highlightedBlockEntityId: occurredInBlock.metadata.recordId.entityId,
    });
  }, [entityOwningShortname, notification]);
};
