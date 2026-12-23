import { frontendUrl } from "@local/hash-isomorphic-utils/environment";

import { maxViews } from "./collection";
import { viewId } from "./model";

import type { ViewGroup } from "./collection";
import type { View } from "./model";

const editorSegments = (path: string) => {
  const parts = path.split("/");
  if (parts.at(-1) === "") {
    parts.pop();
  }
  const id = parts.at(-2);
  if (parts.at(-3) === "views" && id && parts.at(-1) === "edit") {
    return { id, page: parts.slice(0, -3).join("/") || "/" };
  }
};

export const viewPagePath = (path: string) =>
  editorSegments(path)?.page ?? path;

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
  const editor = editorSegments(url.pathname);
  if (!editor) {
    return;
  }
  const { id } = editor;
  const creating = id === "new";
  const sourceId = creating ? url.searchParams.get("template") : id;
  const group = groups.find((candidate) =>
    creating
      ? viewId(candidate).entityUuid === url.searchParams.get("group")
      : candidate.views.some((view) => view.id === id),
  );
  const source = group?.views.find((view) => view.id === sourceId);
  url.pathname = editor.page;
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
