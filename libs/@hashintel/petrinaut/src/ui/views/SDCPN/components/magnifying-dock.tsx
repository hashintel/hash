/**
 * A column of controls that magnify under the pointer the way the macOS
 * Dock does: the item under the pointer grows most, its neighbours less,
 * and the others slide out of the way. Layout never changes; everything is
 * a transform, so the pointer's position over the column stays stable
 * while the items move.
 */
import { Children, useCallback, useRef } from "react";

import { css } from "@hashintel/ds-helpers/css";

import type { PointerEvent, ReactNode } from "react";

/** The scale of the item right under the pointer. */
export const DOCK_MAX_SCALE = 1.6;
/** How far from the pointer, in pixels, magnification fades to about a third. */
export const DOCK_RADIUS = 34;

const itemStyle = css({
  display: "flex",
  justifyContent: "flex-end",
  transformOrigin: "[100% 50%]",
  transition: "[transform 110ms ease-out]",
  willChange: "transform",
});

const columnStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "[2px]",
});

export interface DockItemLayout {
  /** Distance from the column's top to the item's top, in pixels. */
  top: number;
  height: number;
}

export interface DockItemTransform {
  scale: number;
  /** How far the item slides along the column, in pixels. */
  shift: number;
}

/**
 * The transforms for a column of items with the pointer `pointer` pixels
 * from the column's top. Each item's growth is inserted where the item is,
 * and the column stretches away from the pointer, so whatever sits under
 * the pointer stays put, unless that would push the column past its end.
 */
export const dockTransforms = (
  items: readonly DockItemLayout[],
  pointer: number,
  { maxScale = DOCK_MAX_SCALE, radius = DOCK_RADIUS } = {},
): DockItemTransform[] => {
  const scales = items.map((item) => {
    const centre = item.top + item.height / 2;
    const distance = (pointer - centre) / radius;
    return 1 + (maxScale - 1) * Math.exp(-distance * distance);
  });
  const growth = items.map((item, index) => item.height * (scales[index]! - 1));
  // The share of an item's growth that sits above position `at`.
  const growthBefore = (item: DockItemLayout, at: number) =>
    item.height === 0
      ? 0
      : Math.min(1, Math.max(0, (at - item.top) / item.height));
  const transforms = items.map((item, index) => {
    const centre = item.top + item.height / 2;
    let shift = 0;
    for (const [other, otherItem] of items.entries()) {
      shift +=
        growth[other]! *
        (growthBefore(otherItem, centre) - growthBefore(otherItem, pointer));
    }
    return { scale: scales[index]!, shift };
  });
  // The column sits on the canvas's bottom edge, so nothing may grow past
  // it: any overshoot moves the whole column up instead, as the Dock does.
  const columnEnd = Math.max(0, ...items.map((item) => item.top + item.height));
  const overshoot = Math.max(
    0,
    ...items.map(
      (item, index) =>
        item.top +
        item.height / 2 +
        transforms[index]!.shift +
        (item.height * transforms[index]!.scale) / 2 -
        columnEnd,
    ),
  );
  return overshoot > 0
    ? transforms.map(({ scale, shift }) => ({
        scale,
        shift: shift - overshoot,
      }))
    : transforms;
};

export const MagnifyingDock = ({
  children,
  className,
  style,
}: {
  children: ReactNode;
  className?: string;
  style?: React.CSSProperties;
}) => {
  const columnRef = useRef<HTMLDivElement>(null);
  const items = Children.toArray(children);

  const apply = useCallback((pointer: number | null) => {
    const column = columnRef.current;
    if (!column) {
      return;
    }
    const elements = [...column.children] as HTMLElement[];
    if (pointer === null) {
      for (const element of elements) {
        element.style.transform = "";
        element.style.zIndex = "";
      }
      return;
    }
    // offsetTop/offsetHeight read the layout, which transforms leave alone.
    const layouts = elements.map((element) => ({
      top: element.offsetTop,
      height: element.offsetHeight,
    }));
    const transforms = dockTransforms(layouts, pointer);
    for (const [index, element] of elements.entries()) {
      const { scale, shift } = transforms[index]!;
      element.style.transform = `translateY(${shift.toFixed(2)}px) scale(${scale.toFixed(3)})`;
      element.style.zIndex = scale > 1.05 ? "1" : "";
    }
  }, []);

  const handleMove = (event: PointerEvent<HTMLDivElement>) => {
    const column = columnRef.current;
    if (!column) {
      return;
    }
    apply(event.clientY - column.getBoundingClientRect().top);
  };

  return (
    <div
      ref={columnRef}
      className={`${columnStyle} ${className ?? ""}`}
      style={style}
      onPointerMove={handleMove}
      onPointerEnter={handleMove}
      onPointerLeave={() => apply(null)}
      data-magnifying-dock
    >
      {items.map((child, index) => (
        // The column is fixed in order, so the position is the identity.
        // eslint-disable-next-line react/no-array-index-key
        <div key={index} className={itemStyle}>
          {child}
        </div>
      ))}
    </div>
  );
};
