import { z } from "zod";

import { builtInViews } from "./built-in-views";
import { layoutSchema, viewId } from "./model";

import type { View, ViewTarget } from "./model";

const itemSchema = z.object({
  id: z.string().uuid(),
  name: z.string().trim().min(1),
  layout: layoutSchema,
});

export type ViewItem = z.infer<typeof itemSchema>;
export type ViewGroup = ViewTarget & {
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
  const collection = z
    .object({ views: z.array(itemSchema) })
    .safeParse(configuration);
  const original = itemSchema.safeParse({
    id: viewId(target).entityUuid,
    name,
    layout: configuration,
  });
  const items = collection.success
    ? collection.data.views
    : original.success
      ? [original.data]
      : [];
  return items
    .filter(({ id, layout }, index) => {
      const { lookup } = layout;
      if (items.findIndex((item) => item.id === id) !== index) {
        return false;
      }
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
