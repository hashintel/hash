import { Box, Stack } from "@mui/material";
import { useId, useRef, useState } from "react";

import {
  Button,
  Popover,
  Select,
  SortMenu,
  TextInput,
} from "@hashintel/ds-components";

import { DsComponentsScope } from "./ds-components-scope";
import { TableColumnChips } from "./table-column-chips";
import {
  moveColumn,
  type useTableColumns,
  type useTableView,
} from "./use-table-view";

export const TableViewMenu = <Key extends string>({
  columns,
  view,
}: {
  columns?: ReturnType<typeof useTableColumns<{ id: string; title: string }>>;
  view: ReturnType<typeof useTableView<Key>>;
}) => {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const freezeId = useId();
  const groupId = useId();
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
  const { ordered, visible } = columns;
  const available = new Set(ordered.map(({ id }) => id));
  const toggleColumn = (id: string) => {
    update({
      hidden: hidden.includes(id)
        ? hidden.filter((other) => id !== other)
        : [...hidden, id],
    });
  };
  const searchable = ordered.length > 12;
  const matches =
    searchable && search.trim()
      ? ordered.filter(({ title }) =>
          title.toLowerCase().includes(search.trim().toLowerCase()),
        )
      : ordered;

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
                    <Box component="label" htmlFor={groupId}>
                      Group by
                    </Box>
                    <Box sx={{ width: 152 }}>
                      <Select
                        required
                        size="sm"
                        width="fullWidth"
                        htmlForId={groupId}
                        value={view.groupBy}
                        onChange={(groupBy) => update({ groupBy })}
                        items={view.groupOptions}
                      />
                    </Box>
                  </Stack>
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
                        {visible.length} of {ordered.length}
                      </Box>
                    </Box>
                    <Button
                      size="xs"
                      variant="link"
                      disabled={visible.length === ordered.length}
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
                  {matches.length ? (
                    <TableColumnChips
                      columns={matches}
                      requiredId={ordered[0]?.id}
                      frozen={
                        new Set(
                          visible.slice(0, freezeColumns).map(({ id }) => id),
                        )
                      }
                      hidden={hidden}
                      onToggle={toggleColumn}
                      onMove={(from, to) =>
                        update({
                          order: moveColumn(view.order, ordered, from, to),
                        })
                      }
                    />
                  ) : ordered.length ? (
                    "No matching columns"
                  ) : (
                    "No columns available"
                  )}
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
