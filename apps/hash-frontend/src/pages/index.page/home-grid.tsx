import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  pointerWithin,
  PointerSensor,
  useDndContext,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core";
import { sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { Box, Stack, useMediaQuery, useTheme } from "@mui/material";
import { createContext, useContext } from "react";

import { Button } from "@hashintel/ds-components";

import { GripDotsVerticalRegularIcon } from "../../shared/icons/grip-dots-vertical-regular-icon";
import { DsComponentsScope } from "../shared/ds-components-scope";
import { getHomeLayout, homeColumns, moveHomeTile } from "./home-layout";

import type {
  HomeLayout,
  HomeSectionId,
} from "../../shared/use-user-preferences";
import type { CollisionDetection } from "@dnd-kit/core";
import type { ReactNode } from "react";

type Section = { id: HomeSectionId; label: string; content: ReactNode };

const MovableTileContext = createContext<HomeSectionId | null>(null);

const DragHandle = ({ id, title }: { id: HomeSectionId; title: string }) => {
  const { attributes, listeners, setNodeRef } = useDraggable({ id });
  return (
    <DsComponentsScope
      sx={{
        mr: 1,
        "& button": {
          touchAction: "none",
          cursor: "grab",
          "&:active": { cursor: "grabbing" },
        },
      }}
    >
      <Button
        ref={setNodeRef}
        {...attributes}
        {...listeners}
        aria-label={`Move ${title}`}
        iconName="gripVertical"
        variant="subtle"
        size="sm"
        tone="neutral"
      />
    </DsComponentsScope>
  );
};

export const HomeTileHandle = ({ title }: { title: string }) => {
  const id = useContext(MovableTileContext);
  return id && <DragHandle id={id} title={title} />;
};

// Keyboard navigation aligns the dragged handle with the target's top left.
const findTarget: CollisionDetection = (args) =>
  pointerWithin({
    ...args,
    pointerCoordinates: args.pointerCoordinates ?? {
      x: args.collisionRect.left + 8,
      y: args.collisionRect.top + 8,
    },
  });

const HomeTile = ({
  section,
  editing,
}: {
  section: Section;
  editing: boolean;
}) => {
  const { id, content } = section;
  const {
    setNodeRef: setTarget,
    isOver,
    active,
  } = useDroppable({
    id,
    disabled: !editing,
  });
  const isDragging = active?.id === id;
  const highlighted = isOver && !isDragging;
  return (
    <Box
      ref={setTarget}
      sx={{
        minWidth: 0,
        borderRadius: 2,
        opacity: isDragging ? 0.4 : 1,
        outline: "2px solid",
        outlineOffset: 6,
        outlineColor: highlighted ? "blue.50" : "transparent",
        "@media (prefers-reduced-motion: no-preference)": {
          transition: "opacity 120ms ease, outline-color 120ms ease",
        },
      }}
    >
      <MovableTileContext.Provider value={editing ? id : null}>
        {content}
      </MovableTileContext.Provider>
    </Box>
  );
};

const ColumnEnd = ({ column }: { column: keyof HomeLayout }) => {
  const { setNodeRef, isOver } = useDroppable({ id: column });
  return (
    <Box
      ref={setNodeRef}
      sx={{
        display: "grid",
        placeItems: "center",
        minHeight: 80,
        border: "1px dashed",
        borderColor: isOver ? "blue.50" : "gray.30",
        bgcolor: isOver ? "blue.10" : "gray.10",
        color: isOver ? "blue.70" : "gray.60",
        fontSize: 14,
        borderRadius: 2,
      }}
    >
      Drop here
    </Box>
  );
};

const TilePreview = ({ sections }: { sections: Section[] }) => {
  const { active } = useDndContext();
  const tile = sections.find(({ id }) => id === active?.id);
  return (
    <DragOverlay
      dropAnimation={null}
      style={{ width: "max-content", height: "auto", pointerEvents: "none" }}
    >
      {tile && (
        <Stack
          direction="row"
          alignItems="center"
          gap={1}
          sx={{
            px: 1.5,
            py: 1,
            bgcolor: "white",
            borderRadius: 1.5,
            color: "gray.90",
            fontWeight: 600,
            fontSize: 16,
            border: "1px solid",
            borderColor: "blue.30",
            boxShadow: "0 6px 24px rgba(20, 42, 68, 0.14)",
          }}
        >
          <GripDotsVerticalRegularIcon sx={{ fontSize: 18, fill: "blue.70" }} />
          {tile.label}
        </Stack>
      )}
    </DragOverlay>
  );
};

export const HomeGrid = ({
  sections,
  editing,
  savedLayout,
  onChange,
}: {
  sections: Section[];
  editing: boolean;
  savedLayout?: HomeLayout;
  onChange: (layout: HomeLayout) => void;
}) => {
  const theme = useTheme();
  const wide = useMediaQuery(theme.breakpoints.up("lg"));
  const showColumnEnds = editing && wide;
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 4 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: sortableKeyboardCoordinates,
    }),
  );
  const layout = getHomeLayout(
    sections.map(({ id }) => id),
    savedLayout,
  );
  const columns = homeColumns
    .map((column) => ({
      column,
      tiles: layout[column].flatMap((id) =>
        sections.filter((section) => section.id === id),
      ),
    }))
    .filter(({ tiles }) => showColumnEnds || tiles.length);

  return (
    <DndContext
      sensors={sensors}
      collisionDetection={findTarget}
      onDragEnd={({ active, over }) => {
        if (!editing || !over) {
          return;
        }
        const next = moveHomeTile(layout, active.id, over.id);
        if (next !== layout) {
          onChange(next);
        }
      }}
    >
      <Box
        sx={{
          display: "grid",
          gridTemplateColumns: {
            xs: "minmax(0, 1fr)",
            lg:
              columns.length > 1
                ? "minmax(0, 1.2fr) minmax(0, 1fr)"
                : "minmax(0, 1fr)",
          },
          gap: 3.5,
          alignItems: "start",
        }}
      >
        {columns.map(({ column, tiles }) => (
          <Stack key={column} minWidth={0} gap={3.5}>
            {tiles.map((section) => (
              <HomeTile key={section.id} section={section} editing={editing} />
            ))}
            {showColumnEnds && <ColumnEnd column={column} />}
          </Stack>
        ))}
      </Box>
      {editing && <TilePreview sections={sections} />}
    </DndContext>
  );
};
