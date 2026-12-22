import { Box, Stack } from "@mui/material";
import { useId, useRef, useState } from "react";

import {
  Button,
  Chip,
  Popover,
  Select,
  SortMenu,
  TextInput,
} from "@hashintel/ds-components";

import { DsComponentsScope } from "./ds-components-scope";

import type { useTableView } from "./use-table-view";

type Column = { id: string; title: string };

export const TableViewMenu = <Key extends string>({
  columns,
  view,
}: {
  columns?: Column[];
  view: ReturnType<typeof useTableView<Key>>;
}) => {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const freezeId = useId();
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const { sort, setSort, sorters, hidden, update, freezeColumns, freezeLimit } =
    view;
  const sortMenu = (
    <SortMenu<Key>
      position="bottom-end"
      variant={columns ? "subtle" : "ghost"}
      items={sorters}
      value={{
        sortKey: sort.columnKey,
        direction: sort.direction === "asc" ? "ASCENDING" : "DESCENDING",
      }}
      onChange={(columnKey, direction) =>
        setSort({
          columnKey,
          direction: direction === "ASCENDING" ? "asc" : "desc",
        })
      }
    />
  );

  if (!columns) {
    return <DsComponentsScope>{sortMenu}</DsComponentsScope>;
  }

  const close = () => {
    setOpen(false);
    setSearch("");
  };
  const available = new Set(columns.map(({ id }) => id));
  const hiddenCount = hidden.filter((id) => available.has(id)).length;
  const toggleColumn = (id: string) => {
    update({
      hidden: hidden.includes(id)
        ? hidden.filter((other) => id !== other)
        : [...hidden, id],
    });
  };
  const searchable = columns.length > 12;
  const matches =
    searchable && search.trim()
      ? columns.filter(({ title }) =>
          title.toLowerCase().includes(search.trim().toLowerCase()),
        )
      : columns;

  return (
    <DsComponentsScope>
      <Button
        ref={triggerRef}
        size="sm"
        variant="ghost"
        iconName="sliders"
        aria-expanded={open}
        aria-haspopup="dialog"
        pressed={open}
        onClick={() => (open ? close() : setOpen(true))}
      >
        View
      </Button>
      {open && (
        <Popover triggerRef={triggerRef} position="bottom-end" onClose={close}>
          <Popover.Container>
            <Popover.Body withPadding={false}>
              <Stack
                sx={{
                  width: "min(344px, calc(100vw - 32px))",
                  maxHeight: "min(560px, 75vh)",
                  overflowY: "auto",
                  fontSize: 14,
                  color: "gray.80",
                }}
              >
                <Stack sx={{ p: 2, gap: 1.25 }}>
                  <Stack
                    direction="row"
                    alignItems="center"
                    justifyContent="space-between"
                  >
                    Sort by
                    <Box
                      sx={{
                        width: 152,
                        display: "grid",
                        "& > button": { justifyContent: "flex-start" },
                      }}
                    >
                      {sortMenu}
                    </Box>
                  </Stack>
                  <Stack
                    direction="row"
                    alignItems="center"
                    justifyContent="space-between"
                  >
                    <Box component="label" htmlFor={freezeId}>
                      Freeze columns
                    </Box>
                    <Box sx={{ width: 152 }}>
                      <Select
                        required
                        size="sm"
                        width="fullWidth"
                        htmlForId={freezeId}
                        disabled={!freezeLimit}
                        value={String(freezeColumns)}
                        onChange={(value) => update({ frozen: Number(value) })}
                        items={Array.from(
                          { length: freezeLimit + 1 },
                          (_, count) => ({
                            value: String(count),
                            text:
                              count === 0
                                ? "None"
                                : count === 1
                                  ? "First column"
                                  : `First ${count} columns`,
                          }),
                        )}
                      />
                    </Box>
                  </Stack>
                </Stack>
                <Stack
                  sx={{
                    px: 2,
                    py: 1.5,
                    gap: 1.25,
                    borderTop: 1,
                    borderColor: "gray.20",
                  }}
                >
                  <Stack
                    direction="row"
                    alignItems="center"
                    justifyContent="space-between"
                  >
                    <Box>
                      Columns{" "}
                      <Box
                        component="span"
                        sx={{ color: "gray.60", fontSize: 12, ml: 0.5 }}
                      >
                        {columns.length - hiddenCount} of {columns.length}
                      </Box>
                    </Box>
                    <Button
                      size="xs"
                      variant="link"
                      disabled={!hiddenCount}
                      onClick={() =>
                        update({
                          hidden: hidden.filter((id) => !available.has(id)),
                        })
                      }
                    >
                      Show all
                    </Button>
                  </Stack>
                  {searchable && (
                    <TextInput
                      size="sm"
                      width="fullWidth"
                      placeholder="Find a column"
                      prefix={{ iconName: "search" }}
                      clearable
                      value={search}
                      onChange={setSearch}
                    />
                  )}
                  <Stack
                    direction="row"
                    role="group"
                    aria-label="Visible columns"
                    sx={{
                      flexWrap: "wrap",
                      gap: 0.75,
                      maxHeight: "clamp(108px, calc(75vh - 260px), 300px)",
                      overflowY: "auto",
                      p: 0.5,
                      m: -0.5,
                      "& > *": { maxWidth: "100%" },
                    }}
                  >
                    {matches.map(({ id, title }) => {
                      const selected = !hidden.includes(id);
                      const locked = id === columns[0]?.id;
                      return (
                        <Chip
                          key={id}
                          size="md"
                          shape="round"
                          variant={selected ? "soft" : "outline"}
                          color={selected ? "blue" : "grey"}
                          prefix={
                            locked ? { iconName: "lockClosed" } : undefined
                          }
                          aria-pressed={locked ? undefined : selected}
                          onClick={locked ? undefined : () => toggleColumn(id)}
                        >
                          {title}
                        </Chip>
                      );
                    })}
                    {matches.length === 0 &&
                      (columns.length
                        ? "No matching columns"
                        : "No columns available")}
                  </Stack>
                </Stack>
                <Stack
                  direction="row"
                  sx={{ px: 1, py: 0.75, borderTop: 1, borderColor: "gray.20" }}
                >
                  <Button
                    size="xs"
                    variant="ghost"
                    onClick={() => {
                      view.reset();
                      setSearch("");
                    }}
                  >
                    Reset to defaults
                  </Button>
                </Stack>
              </Stack>
            </Popover.Body>
          </Popover.Container>
        </Popover>
      )}
    </DsComponentsScope>
  );
};
