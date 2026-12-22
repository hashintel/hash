import { extractWebIdFromEntityId } from "@blockprotocol/type-system";
import {
  systemEntityTypes,
  systemLinkEntityTypes,
} from "@local/hash-isomorphic-utils/ontology-type-ids";

import { createEntity, getUser } from "../shared/api-queries";
import { expect, test } from "../shared/runtime";

import type { APIRequestContext } from "../shared/runtime";
import type {
  GraphChangeNotification,
  OccurredInEntity,
} from "@local/hash-isomorphic-utils/system-types/graphchangenotification";
import type { Page } from "@local/hash-isomorphic-utils/system-types/shared";

const createNotification = async ({
  draft,
  requestContext,
  targetEntityTitle,
}: {
  draft: boolean;
  requestContext: APIRequestContext;
  targetEntityTitle: string;
}) => {
  const user = await getUser(requestContext);
  if (!user) {
    throw new Error("Cannot create notification without authenticated user");
  }

  const webId = extractWebIdFromEntityId(user.metadata.recordId.entityId);

  const targetEntity = await createEntity<Page>(requestContext, {
    draft,
    entityTypeIds: [systemEntityTypes.page.entityTypeId],
    webId,
    properties: {
      value: {
        "https://hash.ai/@h/types/property-type/title/": {
          value: targetEntityTitle,
          metadata: {
            dataTypeId:
              "https://blockprotocol.org/@blockprotocol/types/data-type/text/v/1",
          },
        },
        "https://hash.ai/@h/types/property-type/fractional-index/": {
          value: "a0",
          metadata: {
            dataTypeId:
              "https://blockprotocol.org/@blockprotocol/types/data-type/text/v/1",
          },
        },
      },
    },
  });

  const notificationEntity = await createEntity<GraphChangeNotification>(
    requestContext,
    {
      draft: false,
      entityTypeIds: [systemEntityTypes.graphChangeNotification.entityTypeId],
      webId,
      properties: {
        value: {
          "https://hash.ai/@h/types/property-type/graph-change-type/": {
            value: "create",
            metadata: {
              dataTypeId:
                "https://blockprotocol.org/@blockprotocol/types/data-type/text/v/1",
            },
          },
        },
      },
    },
  );

  await createEntity<OccurredInEntity>(requestContext, {
    draft,
    entityTypeIds: [systemLinkEntityTypes.occurredInEntity.linkEntityTypeId],
    linkData: {
      leftEntityId: notificationEntity.metadata.recordId.entityId,
      rightEntityId: targetEntity.metadata.recordId.entityId,
    },
    webId,
    properties: {
      value: {
        "https://hash.ai/@h/types/property-type/entity-edition-id/": {
          value:
            targetEntity.metadata.temporalVersioning.decisionTime.start.limit,
          metadata: {
            dataTypeId:
              "https://blockprotocol.org/@blockprotocol/types/data-type/text/v/1",
          },
        },
      },
    },
  });

  return targetEntityTitle;
};

test("new notifications appear in Messages", async ({ page }) => {
  await page.goto("/");

  await expect(
    page.getByRole("heading", { name: /^Welcome back/ }),
  ).toBeVisible();

  await page.goto("/messages");

  await page.waitForURL((url) => url.pathname === "/messages");

  const draftNotificationTitle = new Date().toISOString();

  await expect(
    page.locator(`text=${draftNotificationTitle}`),
  ).not.toBeVisible();

  /** Check notifications linked to draft entities */
  await createNotification({
    draft: true,
    requestContext: page.request,
    targetEntityTitle: draftNotificationTitle,
  });

  await page.reload();

  await expect(page.locator(`text=${draftNotificationTitle}`)).toBeVisible();

  const nonDraftNotificationTitle = new Date().toISOString();

  await expect(
    page.locator(`text=${nonDraftNotificationTitle}`),
  ).not.toBeVisible();

  /** Check notifications linked to non-draft entities */
  await createNotification({
    draft: false,
    requestContext: page.request,
    targetEntityTitle: nonDraftNotificationTitle,
  });

  await page.reload();

  await expect(page.locator(`text=${nonDraftNotificationTitle}`)).toBeVisible();
});

test("old inbox links keep their query parameters", async ({ page }) => {
  for (const [source, target] of [
    ["/invites", "/actions"],
    ["/notifications", "/messages"],
    ["/inbox", "/messages"],
  ] as const) {
    await page.goto(`${source}?from=email`);
    await expect(page).toHaveURL(`${target}?from=email`);
  }
});
