import type { EntityQueryCursor } from "@local/hash-graph-client";

type Page<T> = { notifications: T[]; cursor?: EntityQueryCursor | null };

// A page can have a cursor but no displayable messages if its targets are inaccessible.
export const fillNotificationPreview = async <
  T extends { entity: { entityId: string } },
>(
  first: Page<T>,
  limit: number,
  next: (cursor: EntityQueryCursor) => Promise<Page<T>>,
) => {
  const messages = new Map<string, T>();
  const seen = new Set<string>();
  let page = first;
  for (;;) {
    for (const notification of page.notifications) {
      messages.set(notification.entity.entityId, notification);
      if (messages.size === limit) {
        return [...messages.values()];
      }
    }
    if (!page.cursor) {
      return [...messages.values()];
    }
    const key = JSON.stringify(page.cursor);
    if (seen.has(key)) {
      throw new Error("The notification cursor did not advance.");
    }
    seen.add(key);
    page = await next(page.cursor);
  }
};
