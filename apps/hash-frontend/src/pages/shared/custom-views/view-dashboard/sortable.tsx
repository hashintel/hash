import {
  closestCenter,
  DndContext,
  KeyboardSensor,
  PointerSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import {
  arrayMove,
  horizontalListSortingStrategy,
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
} from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";

import { Button } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";

import type { ReactNode } from "react";

export const Reorder = <T,>({
  items,
  id,
  onChange,
  horizontal,
  children,
}: {
  items: T[];
  id: (item: T) => string;
  onChange?: (items: T[]) => void;
  horizontal?: boolean;
  children: ReactNode;
}) => {
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );
  if (!onChange) {
    return children;
  }
  const ids = items.map(id);
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={closestCenter}
      accessibility={{
        announcements: {
          onDragStart: ({ active }) =>
            `Moving item ${ids.indexOf(String(active.id)) + 1} of ${
              ids.length
            }.`,
          onDragOver: ({ over }) =>
            over
              ? `Position ${ids.indexOf(String(over.id)) + 1} of ${ids.length}.`
              : undefined,
          onDragEnd: ({ over }) =>
            over
              ? `Placed at position ${ids.indexOf(String(over.id)) + 1}.`
              : "Order unchanged.",
          onDragCancel: () => "Order unchanged.",
        },
      }}
      onDragEnd={({ active, over }) => {
        if (over && active.id !== over.id) {
          onChange(
            arrayMove(
              items,
              ids.indexOf(String(active.id)),
              ids.indexOf(String(over.id)),
            ),
          );
        }
      }}
    >
      <SortableContext
        items={ids}
        strategy={horizontal ? horizontalListSortingStrategy : undefined}
      >
        {children}
      </SortableContext>
    </DndContext>
  );
};

export const EditableItem = ({
  id,
  title,
  onRemove,
  edit,
  children,
  column = false,
}: {
  id: string;
  title: string;
  onRemove: () => void;
  edit: ReactNode;
  children: ReactNode;
  column?: boolean;
}) => {
  const {
    attributes,
    listeners,
    setNodeRef,
    setActivatorNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id });
  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Translate.toString(transform),
        transition,
        zIndex: isDragging ? 3 : undefined,
      }}
      className={cx(
        css({ display: "flex", gap: "1", minWidth: "0", position: "relative" }),
        column
          ? css({ alignItems: "center" })
          : css({ bg: "bgSolid.min", p: "2", alignItems: "flex-start" }),
      )}
    >
      <Button
        size="xs"
        variant="ghost"
        tone="neutral"
        ref={setActivatorNodeRef}
        {...attributes}
        {...listeners}
        aria-label={`Move ${title}`}
        iconName="gripVertical"
        className={css({
          touchAction: "none",
          cursor: "grab",
          _active: { cursor: "grabbing" },
        })}
      />
      <div
        className={cx(
          css({ flex: "1" }),
          column ? css({ minWidth: "[max-content]" }) : css({ minWidth: "0" }),
        )}
      >
        {children}
      </div>
      {edit}
      <Button
        size="xs"
        variant="ghost"
        tone="neutral"
        onClick={onRemove}
        aria-label={`Remove ${title}`}
        iconName="close"
      />
    </div>
  );
};
