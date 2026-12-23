import type { Lookup } from "../model";
import type { Layout } from "react-grid-layout";

export const rowHeight = 24;
export const panelGap = 12;
const maxHeight = 24;

export type Positions = NonNullable<Lookup["grid"]>;

/** Keep positions attached to their metric through insertions, edits and removals. */
export const positionPanels = (
  keys: string[],
  grid: Lookup["grid"],
  tableHeight?: number,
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
          // Grid items have a gap between rows but no trailing gap.
          h: Math.min(
            maxHeight,
            Math.max(
              6,
              Math.ceil(
                ((tableHeight ?? 0) + panelGap) / (rowHeight + panelGap),
              ),
            ),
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
      maxH: maxHeight,
    };
  });
  return items;
};

export const savePositions = (layout: Layout): Positions =>
  layout.map(({ i, x, y, w, h }) => ({ i, x, y, w, h }));
