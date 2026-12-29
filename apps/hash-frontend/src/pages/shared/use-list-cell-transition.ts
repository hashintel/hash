import { GridCellKind } from "@glideapps/glide-data-grid";
import { useMediaQuery } from "@mui/material";
import { useMemo } from "react";

import type {
  DataEditorProps,
  DrawArgs,
  GridCell,
} from "@glideapps/glide-data-grid";

type DrawCell = NonNullable<DataEditorProps["drawCell"]>;

// Glide passes its renderer arguments through to drawCell. Older versions may
// omit the frame clock or redraw request, in which case draw at rest.
type CellArgs = Parameters<DrawCell>[0] &
  Partial<Pick<DrawArgs<GridCell>, "frameTime" | "requestAnimationFrame">>;

export const createListCellTransition = (): DrawCell => {
  let startedAt: number | undefined;
  let finished = false;

  return (
    { ctx, cell, row, col, frameTime, requestAnimationFrame }: CellArgs,
    draw,
  ) => {
    if (
      finished ||
      frameTime === undefined ||
      !requestAnimationFrame ||
      (cell.kind === GridCellKind.Text && !cell.displayData)
    ) {
      draw();
      return;
    }

    // One clock per list, starting with real content. Scrolling and sorting
    // after the entrance should draw new cells immediately.
    startedAt ??= frameTime;
    const elapsed = frameTime - startedAt;
    const delay = Math.min(row, 7) * 14 + Math.min(col, 4) * 6;
    const duration = 320;
    if (elapsed >= duration + delay) {
      finished = elapsed >= duration + 7 * 14 + 4 * 6;
      draw();
      return;
    }

    const progress = Math.max(0, elapsed - delay) / duration;
    const offset = 6 * (1 - progress) ** 3 * Math.cos(2 * Math.PI * progress);
    ctx.save();
    ctx.globalAlpha *= 1 - (1 - Math.min(1, progress * 2)) ** 2;
    ctx.translate(0, offset);
    draw();
    ctx.restore();
    requestAnimationFrame();
  };
};

export const useListCellTransition = (list: string | undefined) => {
  const reducedMotion = useMediaQuery("(prefers-reduced-motion: reduce)");
  return useMemo(
    () => (list && !reducedMotion ? createListCellTransition() : undefined),
    [list, reducedMotion],
  );
};
