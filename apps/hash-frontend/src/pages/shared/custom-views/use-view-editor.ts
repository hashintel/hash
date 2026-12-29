import { useRouter } from "next/router";
import { useEffect, useMemo, useState } from "react";

import { generateUuid } from "@local/hash-isomorphic-utils/generate-uuid";

import { editViewPath, readViewRoute, viewTabPath } from "./view-route";

import type { ViewGroup, ViewItem } from "./collection";
import type { Layout, View } from "./model";

type Draft = ViewItem & { isDefault: boolean; published: boolean };
type Session = {
  path: string;
  group: ViewGroup;
  initial: Draft;
  current: Draft;
  before: Draft[];
  after: Draft[];
};

export const copyName = (group: ViewGroup, source: View) => {
  const names = new Set(group.views.map(({ name }) => name.toLowerCase()));
  for (let index = 1; ; index++) {
    const suffix = index === 1 ? " copy" : ` copy ${index}`;
    const name = source.name.slice(0, 48 - suffix.length).trimEnd() + suffix;
    if (!names.has(name.toLowerCase())) {
      return name;
    }
  }
};

export const useViewEditor = (
  groups: ViewGroup[],
  isInSlide: boolean,
  loading: boolean,
  slideTab?: string,
) => {
  const router = useRouter();
  const [session, setSession] = useState<Session>();
  const path = router.asPath;
  const route = useMemo(
    () => (isInSlide ? undefined : readViewRoute(path, groups)),
    [path, groups, isInSlide],
  );
  const target = route?.target;
  const start = (group: ViewGroup, source?: View, slidePath?: string) => {
    const page = slidePath ? viewTabPath(slidePath, slideTab) : path;
    const destination = editViewPath(page, group, source);
    if (isInSlide) {
      // Navigating this window would discard drafts in every parent slide.
      window.open(destination, "_blank", "noopener,noreferrer");
      return;
    }
    void router.push(destination);
  };
  const close = (tab?: string | null) => {
    if (route) {
      const page =
        tab === undefined
          ? route.page
          : viewTabPath(route.page, tab ?? undefined);
      void router.replace(page, undefined, { shallow: true, scroll: false });
    }
  };

  // Keep the version that was opened, even when Apollo refreshes the collection.
  useEffect(() => {
    if (!route) {
      setSession(undefined);
      return;
    }
    if (!target || loading || session?.path === path) {
      return;
    }
    const { group, source } = target;
    const current: Draft = {
      id: source?.id ?? generateUuid(),
      published: source?.record?.published ?? false,
      name: source?.name ?? "",
      isDefault: !group.views.length || source?.id === group.views[0]?.id,
      layout: source?.layout ?? {
        fields: [],
        lookup:
          group.kind === "type"
            ? {
                typeBaseUrl: group.type.metadata.recordId.baseUrl,
                direction: "instances",
                columns: [],
                metrics: [],
                showTable: false,
              }
            : undefined,
      },
    };
    setSession({
      path,
      group,
      initial: current,
      current,
      before: [],
      after: [],
    });
  }, [path, route, target, loading, session?.path]);
  const cancel = () => close();
  const navigation = {
    cancel,
    start,
    close,
    editing: !!route,
    unavailable: !!route && !loading && !target,
  };
  if (!session || session.path !== path || !target) {
    return { ...navigation, editor: undefined };
  }
  const { group, current, initial, before, after } = session;
  const change = (changes: Partial<Draft>) =>
    setSession({
      ...session,
      current: { ...current, ...changes },
      before: [...before.slice(-49), current],
      after: [],
    });
  const previous = before.at(-1);
  const next = after[0];
  return {
    ...navigation,
    editor: {
      group,
      current,
      existing: group.views.find((view) => view.id === current.id),
      dirty: current !== initial,
      change,
      updateLayout: (layout: Layout) => change({ layout }),
      undo: previous
        ? () =>
            setSession({
              ...session,
              current: previous,
              before: before.slice(0, -1),
              after: [current, ...after],
            })
        : undefined,
      redo: next
        ? () =>
            setSession({
              ...session,
              current: next,
              before: [...before, current],
              after: after.slice(1),
            })
        : undefined,
    },
  };
};
export type Editor = NonNullable<ReturnType<typeof useViewEditor>["editor"]>;
