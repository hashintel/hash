import { z } from "zod";

import { builtInViews } from "./built-in-views";
import { hasViewContent, layoutSchema } from "./model";

import type { StoredView, View, ViewTarget } from "./model";

export const maxViews = 32;

const itemSchema = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(64),
  layout: layoutSchema,
});

export type ViewItem = z.infer<typeof itemSchema>;
export type ViewGroup = ViewTarget & {
  views: View[];
  editable: boolean;
};

export type ViewRecord = StoredView & { configuration: unknown };

const configurationSchema = z.object({
  view: itemSchema,
  views: z.never().optional(),
  published: z.boolean(),
  promotedAt: z.string().datetime().nullish(),
});

// Only copy the edited layout into its graph entity. Its public read permission
// applies to every edition, so storing sibling layouts here would expose them.
export const writeView = (
  { id, name, layout }: ViewItem,
  published: boolean,
  promote: boolean,
  existing?: View,
) => ({
  view: { id, name: name.trim(), layout },
  published,
  promotedAt:
    promote && (!existing?.isDefault || !existing.record)
      ? new Date().toISOString()
      : (existing?.record?.promotedAt ?? null),
});

export const readViews = (
  target: ViewTarget,
  records: ViewRecord[],
): View[] | undefined => {
  if (records.length > maxViews) {
    return;
  }
  const views: View[] = [];
  const seen = new Set<string>();
  for (const { configuration, ...record } of records) {
    const result = configurationSchema.safeParse(configuration);
    if (!result.success) {
      return;
    }
    const { view, published, promotedAt } = result.data;
    const { lookup } = view.layout;
    const valid =
      target.kind === "type"
        ? lookup?.direction === "instances" &&
          lookup.typeBaseUrl === target.type.metadata.recordId.baseUrl
        : lookup?.direction !== "instances" && hasViewContent(view.layout);
    if (!valid || seen.has(view.id)) {
      return;
    }
    seen.add(view.id);
    views.push({
      ...target,
      ...view,
      record: { ...record, published, promotedAt: promotedAt ?? undefined },
      isDefault: false,
    });
  }
  for (const template of builtInViews(target)) {
    if (!seen.has(template.id)) {
      views.push(template);
    }
  }
  // A promotion changes only the selected view. Removing or hiding it falls
  // back to the previous visible default, then the built-in or oldest view.
  views.sort(
    (left, right) =>
      (right.record?.promotedAt ?? "").localeCompare(
        left.record?.promotedAt ?? "",
      ) ||
      (left.record?.createdAt ?? "").localeCompare(
        right.record?.createdAt ?? "",
      ) ||
      left.id.localeCompare(right.id),
  );
  return views.map((view, index) => ({ ...view, isDefault: index === 0 }));
};

export const resolveView = (
  views: View[],
  defaultView: View | undefined,
  requested: unknown,
) => {
  if (!requested || requested === "custom") {
    return defaultView;
  }
  return views.find(
    (view) =>
      requested === view.id ||
      (view.isDefault && requested === view.type.metadata.recordId.baseUrl),
  );
};
