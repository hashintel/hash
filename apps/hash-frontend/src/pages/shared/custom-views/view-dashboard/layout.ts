import type { Lookup } from "../model";
import type { Layout } from "react-grid-layout";

export type Positions = NonNullable<Lookup["grid"]>;

/** Keep positions attached to their metric through insertions, edits and removals. */
export const positionPanels = (
  keys: string[],
  grid: Lookup["grid"],
  rowCount: number,
): Layout => {
  const metrics = keys.filter((key) => key !== "table");
  const columns = metrics.length === 4 ? 2 : Math.min(3, metrics.length || 1);
  let bottom = Math.max(
    0,
    ...(grid ?? [])
      .filter(({ i }) => keys.includes(i))
      .map(({ y, h }) => y + h),
  );
  const items = keys.map((i, index) => {
    const table = i === "table";
    const saved = grid?.find((position) => position.i === i);
    const minW = table ? 5 : 3;
    const minH = table ? 5 : 4;
    const defaults = table
      ? {
          x: 0,
          y: Math.ceil(metrics.length / columns) * 5,
          w: 12,
          h: Math.min(
            14,
            Math.max(6, Math.ceil((Math.min(rowCount, 10) * 43 + 108) / 36)),
          ),
        }
      : {
          x: (index % columns) * (12 / columns),
          y: Math.floor(index / columns) * 5,
          w: 12 / columns,
          h: 5,
        };
    const fallback = grid?.length ? { ...defaults, x: 0, y: bottom } : defaults;
    const { x, y, w, h } = saved ?? fallback;
    const width = Math.max(w, minW);
    const height = Math.max(h, minH);
    bottom = Math.max(bottom, y + height);
    return {
      i,
      x: Math.min(x, 12 - width),
      y,
      w: width,
      h: height,
      minW,
      minH,
      maxH: 24,
    };
  });
  return items;
};

export const savePositions = (layout: Layout): Positions =>
  layout.map(({ i, x, y, w, h }) => ({ i, x, y, w, h }));
