import {
  DndContext,
  DragOverlay,
  MouseSensor,
  pointerWithin,
  TouchSensor,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { SortableContext, useSortable } from "@dnd-kit/sortable";
import PushPinOutlined from "@mui/icons-material/PushPinOutlined";
import { Box, Portal, Stack } from "@mui/material";
import { useRef, useState } from "react";

import { Chip } from "@hashintel/ds-components";

type Column = { id: string; title: string };
type Props = {
  columns: Column[];
  requiredId?: string;
  frozen: Set<string>;
  hidden: string[];
  onMove: (from: string, to: string) => void;
  onToggle: (id: string) => void;
};

const ColumnChip = ({
  column: { id, title },
  columns,
  requiredId,
  frozen,
  hidden,
  onMove,
  onToggle,
}: Props & { column: Column }) => {
  const locked = id === requiredId;
  const selected = locked || !hidden.includes(id);
  const { activeIndex, index, isDragging, isOver, listeners, setNodeRef } =
    useSortable({ id, disabled: { draggable: locked, droppable: locked } });
  const hint = locked
    ? "Always visible in the first position"
    : "Drag or press Alt + Left or Right to reorder";

  return (
    <Box
      ref={setNodeRef}
      {...listeners}
      title={hint}
      onKeyDown={(event) => {
        if (!event.altKey || !["ArrowLeft", "ArrowRight"].includes(event.key)) {
          return;
        }
        event.preventDefault();
        const target = columns[index + (event.key === "ArrowLeft" ? -1 : 1)];
        if (target && target.id !== requiredId) {
          onMove(id, target.id);
        }
      }}
      sx={{
        display: "flex",
        maxWidth: "100%",
        position: "relative",
        p: "3px",
        opacity: isDragging ? 0.4 : 1,
        "& > button": { cursor: "grab" },
        // Mark the insertion point without stretching chips across wrapped rows.
        ...(isOver &&
          !isDragging &&
          !locked && {
            "&::after": {
              content: '""',
              position: "absolute",
              top: 3,
              bottom: 3,
              [activeIndex < index ? "right" : "left"]: -1,
              width: 2,
              borderRadius: 1,
              bgcolor: "blue.60",
            },
          }),
      }}
    >
      <Chip
        shape="round"
        variant={selected ? "soft" : "outline"}
        color={selected ? "blue" : "grey"}
        prefix={
          locked
            ? { iconName: "lockClosed" }
            : frozen.has(id)
              ? { children: <PushPinOutlined sx={{ fontSize: 12 }} /> }
              : undefined
        }
        aria-description={frozen.has(id) ? `Frozen. ${hint}` : hint}
        aria-keyshortcuts={locked ? undefined : "Alt+ArrowLeft Alt+ArrowRight"}
        aria-pressed={locked ? undefined : selected}
        onClick={locked ? undefined : () => onToggle(id)}
      >
        {title}
      </Chip>
    </Box>
  );
};

export const TableColumnChips = (props: Props) => {
  const { columns, onMove, hidden } = props;
  const list = useRef<HTMLDivElement>(null);
  const [dragged, setDragged] = useState<Column>();
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: 200, tolerance: 5 },
    }),
  );
  return (
    <DndContext
      sensors={sensors}
      collisionDetection={(args) => {
        const point = args.pointerCoordinates;
        const bounds = list.current?.getBoundingClientRect();
        if (
          !point ||
          !bounds ||
          point.y < bounds.top ||
          point.y > bounds.bottom
        ) {
          return [];
        }
        return pointerWithin(args);
      }}
      onDragStart={({ active }) =>
        setDragged(columns.find(({ id }) => id === active.id))
      }
      onDragCancel={() => setDragged(undefined)}
      onDragEnd={({ active, over }) => {
        setDragged(undefined);
        if (over && over.id !== active.id) {
          onMove(String(active.id), String(over.id));
        }
      }}
    >
      <Box sx={{ fontSize: 12, color: "gray.60" }}>
        Drag to reorder. Click to show or hide.
      </Box>
      <Stack
        ref={list}
        direction="row"
        role="group"
        aria-label="Visible columns"
        sx={{
          flexWrap: "wrap",
          maxHeight: "clamp(108px, calc(75vh - 284px), 300px)",
          overflowY: "auto",
          m: "-3px",
        }}
      >
        <SortableContext items={columns}>
          {columns.map((column) => (
            <ColumnChip key={column.id} column={column} {...props} />
          ))}
        </SortableContext>
      </Stack>
      <Portal>
        <DragOverlay
          dropAnimation={null}
          zIndex={2000}
          style={{ pointerEvents: "none" }}
        >
          {dragged && (
            <Box
              className="hash-ds-root"
              sx={{ display: "flex", p: "3px" }}
              style={{ background: "transparent" }}
            >
              <Chip
                shape="round"
                color={hidden.includes(dragged.id) ? "grey" : "blue"}
              >
                {dragged.title}
              </Chip>
            </Box>
          )}
        </DragOverlay>
      </Portal>
    </DndContext>
  );
};
