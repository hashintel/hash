import { useRouter } from "next/router";
import { createRef, useCallback, useState } from "react";

import { frontendUrl } from "@local/hash-isomorphic-utils/environment";

import { isSlideList, readSlide, slidePath } from "./slide-route";

import type { SlideItem } from "./types";
import type { RefObject } from "react";

export type SlideEntry = {
  item: SlideItem;
  ref: RefObject<HTMLDivElement | null>;
  tab?: string;
};
type Stack = { items: SlideEntry[]; currentIndex: number };
const empty: Stack = { items: [], currentIndex: 0 };

const sameSlide = (active: SlideItem, item: SlideItem) =>
  active.kind === item.kind &&
  active.itemId === item.itemId &&
  (active.kind !== "entity" ||
    item.kind !== "entity" ||
    active.fromType === item.fromType);

const restore = (path: string | undefined, stack: Stack): Stack => {
  const item = path && readSlide(path);
  if (!item) {
    return empty;
  }
  const { searchParams } = new URL(path, frontendUrl);
  const tab = searchParams.get("slideTab") ?? undefined;
  // Only repeats carry an index. Back to the original URL must select the
  // first visit, even when the most recent visit has the same type and ID.
  const requested = searchParams.get("slideIndex");
  const visit = requested === null ? undefined : stack.items[Number(requested)];
  const index =
    visit && sameSlide(visit.item, item)
      ? Number(requested)
      : stack.items.findIndex((entry) => sameSlide(entry.item, item));
  if (index < 0) {
    return { items: [{ item, tab, ref: createRef() }], currentIndex: 0 };
  }
  return {
    items: stack.items.map((entry, i) =>
      i === index ? { ...entry, tab } : entry,
    ),
    currentIndex: index,
  };
};

export const useSlideNavigation = (
  rewrite?: (item: SlideItem) => SlideItem,
) => {
  const router = useRouter();
  const path =
    !rewrite && router.isReady && isSlideList(router.asPath)
      ? router.asPath
      : undefined;
  const [location, setLocation] = useState(path);
  const [stack, setStack] = useState(() => restore(path, empty));
  if (location !== path) {
    setLocation(path);
    setStack(restore(path, stack));
  }
  const { items, currentIndex } = stack;
  const navigate = useCallback(
    (next: Stack, method: "push" | "replace" = "replace") => {
      setStack(next);
      if (path) {
        const active = next.items[next.currentIndex];
        const repeated =
          active &&
          next.items.some(
            (entry, index) =>
              index < next.currentIndex && sameSlide(entry.item, active.item),
          );
        const href = slidePath(
          path,
          active?.item,
          active?.tab,
          repeated ? next.currentIndex : undefined,
        );
        if (href !== path) {
          void router[method](href, undefined, {
            shallow: true,
            scroll: false,
          });
        }
      }
    },
    [router, path],
  );

  const pushToSlideStack = useCallback(
    (unchecked: SlideItem) => {
      const item = rewrite?.(unchecked) ?? unchecked;
      const previous = items.slice(0, currentIndex + 1);
      navigate(
        {
          items: [...previous, { item, ref: createRef() }],
          currentIndex: previous.length,
        },
        "push",
      );
    },
    [items, currentIndex, navigate, rewrite],
  );

  const replaceItem = useCallback(
    (item: SlideItem) => {
      navigate({
        items: items.map((entry, i) =>
          i === currentIndex
            ? {
                ...entry,
                item: {
                  ...item,
                  onEscape: item.onEscape ?? entry.item.onEscape,
                },
              }
            : entry,
        ),
        currentIndex,
      });
    },
    [items, currentIndex, navigate],
  );
  const removeItem = useCallback(() => {
    navigate({
      items: items.slice(0, currentIndex),
      currentIndex: Math.max(0, currentIndex - 1),
    });
  }, [items, currentIndex, navigate]);
  const dismiss = useCallback(() => navigate(empty), [navigate]);
  // Callers navigating to a different page already own the next URL. Closing
  // the overlay there must not start a competing router.replace().
  const closeSlideStack = useCallback(() => setStack(empty), []);
  const selectIndex = useCallback(
    (index: number) => navigate({ items, currentIndex: index }),
    [items, navigate],
  );
  const selectTab = useCallback(
    (tab?: string) => {
      navigate({
        items: items.map((entry, i) =>
          i === currentIndex ? { ...entry, tab } : entry,
        ),
        currentIndex,
      });
    },
    [items, currentIndex, navigate],
  );
  return {
    items,
    currentIndex,
    pushToSlideStack,
    replaceItem,
    removeItem,
    closeSlideStack,
    dismiss,
    selectIndex,
    selectTab,
  };
};
