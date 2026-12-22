import { frontendUrl } from "@local/hash-isomorphic-utils/environment";

import { maxViews } from "./collection";
import { viewId } from "./model";

import type { ViewGroup } from "./collection";
import type { View } from "./model";

const editSuffix = /\/views\/([^/]+)\/edit\/?$/;

export const viewPagePath = (path: string) => path.replace(editSuffix, "");

export const editViewPath = (
  page: string,
  group: ViewGroup,
  source?: View,
  copy = false,
) => {
  const url = new URL(page, frontendUrl);
  const existing = source && !copy;
  url.pathname = `${url.pathname.replace(/\/$/, "")}/views/${existing ? source.id : "new"}/edit`;
  if (!existing) {
    url.searchParams.set("group", viewId(group).entityUuid);
    if (source) {
      url.searchParams.set("template", source.id);
    }
  }
  return url.pathname + url.search;
};

export const readViewRoute = (path: string, groups: ViewGroup[]) => {
  const url = new URL(path, frontendUrl);
  const id = editSuffix.exec(url.pathname)?.[1];
  if (!id) {
    return;
  }
  const creating = id === "new";
  const sourceId = creating ? url.searchParams.get("template") : id;
  const group = groups.find((candidate) =>
    creating
      ? viewId(candidate).entityUuid === url.searchParams.get("group")
      : candidate.views.some((view) => view.id === id),
  );
  const source = group?.views.find((view) => view.id === sourceId);
  url.pathname = viewPagePath(url.pathname);
  if (creating) {
    url.searchParams.delete("group");
    url.searchParams.delete("template");
  }
  return {
    page: url.pathname + url.search,
    target:
      group?.editable &&
      (!creating || group.views.length < maxViews) &&
      (sourceId === null || source)
        ? { group, source, creating }
        : undefined,
  };
};

export const viewTabPath = (page: string, id?: string) => {
  const url = new URL(page, frontendUrl);
  if (id) {
    url.searchParams.set("tab", id);
  } else {
    url.searchParams.delete("tab");
  }
  return url.pathname + url.search + url.hash;
};
