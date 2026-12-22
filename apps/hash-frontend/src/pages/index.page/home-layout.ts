import type {
  HomeLayout,
  HomeSectionId,
} from "../../shared/use-user-preferences";
import type { UniqueIdentifier } from "@dnd-kit/core";

export const homeColumns = ["left", "right"] as const;

export const getHomeLayout = (
  visible: HomeSectionId[],
  saved?: HomeLayout,
): HomeLayout => {
  if (!Array.isArray(saved?.left) || !Array.isArray(saved.right)) {
    return {
      left: visible.filter((_, index) => index === 0 || index >= 3),
      right: visible.slice(1, 3),
    };
  }

  // Keep hidden tiles in their slots so showing one again restores its position.
  const left = [...new Set(saved.left)];
  const right = [...new Set(saved.right)].filter((id) => !left.includes(id));
  for (const id of visible) {
    if (!left.includes(id) && !right.includes(id)) {
      const column = left.length <= right.length ? left : right;
      column.push(id);
    }
  }
  return { left, right };
};

export const moveHomeTile = (
  layout: HomeLayout,
  source: UniqueIdentifier,
  target: UniqueIdentifier,
): HomeLayout => {
  const tiles = [...layout.left, ...layout.right];
  const from = tiles.find((id) => id === source);
  if (!from || source === target) {
    return layout;
  }

  if (target === "left" || target === "right") {
    if (layout[target].at(-1) === from) {
      return layout;
    }
    const next = {
      left: layout.left.filter((id) => id !== from),
      right: layout.right.filter((id) => id !== from),
    };
    next[target].push(from);
    return next;
  }

  const to = tiles.find((id) => id === target);
  if (!to) {
    return layout;
  }
  const swap = (id: HomeSectionId) =>
    id === from ? to : id === to ? from : id;
  return { left: layout.left.map(swap), right: layout.right.map(swap) };
};
