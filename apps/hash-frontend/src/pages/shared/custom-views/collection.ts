import { z } from "zod";

import { builtInViews } from "./built-in-views";
import { layoutSchema, viewId } from "./model";

import type { View, ViewTarget } from "./model";
import type { EntityId } from "@blockprotocol/type-system";

export const maxViews = 32;

const itemSchema = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1).max(64),
  layout: layoutSchema,
});

export type ViewItem = z.infer<typeof itemSchema>;
export type ViewGroup = ViewTarget & {
  entityId?: EntityId;
  editionId?: string;
  views: View[];
  editable: boolean;
};

// The first entry is the default for this scope, independent of the order of types.
export const readViews = (
  target: ViewTarget,
  name: unknown,
  configuration: unknown,
): View[] => {
  if (configuration === undefined && name === undefined) {
    return builtInViews(target);
  }
  let items: ViewItem[];
  if (
    configuration &&
    typeof configuration === "object" &&
    "views" in configuration
  ) {
    const { views } = configuration;
    // Check the size before Zod walks every nested layout.
    if (!Array.isArray(views) || views.length > maxViews) {
      return [];
    }
    const result = z.array(itemSchema).safeParse(views);
    items = result.success ? result.data : [];
  } else {
    const original = itemSchema.safeParse({
      id: viewId(target).entityUuid,
      name,
      layout: configuration,
    });
    items = original.success ? [original.data] : [];
  }
  const seen = new Set<string>();
  return items
    .filter(({ id, layout }) => {
      const { lookup } = layout;
      if (seen.has(id)) {
        return false;
      }
      seen.add(id);
      return target.kind === "type"
        ? lookup?.direction === "instances" &&
            lookup.typeBaseUrl === target.type.metadata.recordId.baseUrl
        : lookup?.direction !== "instances" &&
            (layout.fields.length > 0 || !!lookup);
    })
    .map((item, index) => ({ ...target, ...item, isDefault: index === 0 }));
};

export const writeViews = (
  views: ViewItem[],
  item: ViewItem,
  action: "save" | "default" | "remove",
) => {
  if (
    views.length >= maxViews &&
    action !== "remove" &&
    !views.some(({ id }) => id === item.id)
  ) {
    throw new Error(`A collection can have up to ${maxViews} views.`);
  }
  const next = views.map(({ id, name, layout }) => ({ id, name, layout }));
  const existing = next.findIndex(({ id }) => id === item.id);
  if (existing !== -1) {
    next.splice(existing, 1);
  }
  if (action !== "remove") {
    const index =
      action === "default" ? 0 : existing === -1 ? next.length : existing;
    next.splice(index, 0, {
      id: item.id,
      name: item.name.trim(),
      layout: item.layout,
    });
  }
  return { views: next };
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
