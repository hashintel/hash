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

const restore = (path: string | undefined, stack: Stack): Stack => {
  const item = path && readSlide(path);
  if (!item) {
    return empty;
  }
  const tab =
    new URL(path, frontendUrl).searchParams.get("slideTab") ?? undefined;
  // Reuse live entries on Back and Forward so a save can still refresh the
  // originating dashboard. A pasted URL has only the visible item.
  const index = stack.items.findLastIndex(
    ({ item: active }) =>
      active.kind === item.kind &&
      active.itemId === item.itemId &&
      (active.kind !== "entity" ||
        item.kind !== "entity" ||
        active.fromType === item.fromType),
  );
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
  const [fromSlide, setFromSlide] = useState<string>();
  const [stack, setStack] = useState(() => restore(path, empty));
  if (location !== path) {
    // Only an in-app transition from a routed slide has a known Back
    // destination. A fresh editor link must stay within HASH on Cancel.
    setFromSlide(
      location && readSlide(location) && !path ? router.asPath : undefined,
    );
    setLocation(path);
    setStack(restore(path, stack));
  } else if (fromSlide && fromSlide !== router.asPath) {
    setFromSlide(undefined);
  }
  const { items, currentIndex } = stack;
  const navigate = useCallback(
    (next: Stack, method: "push" | "replace" = "replace") => {
      setStack(next);
      if (path) {
        const active = next.items[next.currentIndex];
        const href = slidePath(path, active?.item, active?.tab);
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
          i === currentIndex ? { ...entry, item } : entry,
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
    cameFromSlide: fromSlide === router.asPath && !!fromSlide,
    selectIndex,
    selectTab,
  };
};
