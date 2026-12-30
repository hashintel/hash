import { useMemo, useState } from "react";

import { Button, Icon } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";

import { useSlideStack } from "../../slide-stack";
import { hint, surface } from "../styles";
import { displayValue } from "./display-value";
import { numericUnit } from "./metrics";
import { ScheduleChip, ScheduleNote } from "./schedule-status";
import { EditableItem, Reorder } from "./sortable";
import { groupTableRows } from "./table-rows";

import type { TableSettings } from "../model";
import type { ScheduleStatus } from "../schedule";
import type { Result } from "./metrics";
import type { BaseUrl } from "@blockprotocol/type-system";
import type { ReactNode } from "react";

const table = css({
  width: "full",
  borderCollapse: "separate",
  borderSpacing: "0",
  textStyle: "sm",
  color: "fg.body",
  "& th, & td": { p: "3", textAlign: "left", verticalAlign: "middle" },
  "& thead th": {
    position: "sticky",
    top: "0",
    zIndex: "[1]",
    fontWeight: "medium",
    textStyle: "xs",
    color: "fg.muted",
    bg: "bgSolid.surface",
    whiteSpace: "nowrap",
  },
  "& tbody th": {
    bg: "bgSolid.surface",
    py: "1",
    borderTopWidth: "[1px]",
    borderTopStyle: "solid",
    borderColor: "bd.subtle",
  },
  "& td": {
    fontVariantNumeric: "tabular-nums",
    maxWidth: "[300px]",
    overflowWrap: "anywhere",
    borderTopWidth: "[1px]",
    borderTopStyle: "solid",
    borderColor: "bd.subtle",
  },
  "& [data-numeric=true]": { textAlign: "right" },
  "& tr[data-link=true]": { cursor: "pointer", _hover: { bg: "bg.subtle" } },
});
const RowGroup = ({
  title,
  span,
  count,
  children,
}: {
  title?: string;
  span: number;
  count: number;
  children: ReactNode;
}) => {
  const [collapsed, setCollapsed] = useState(false);
  return (
    <tbody>
      {title && (
        <tr>
          <th scope="rowgroup" colSpan={span}>
            <Button
              size="sm"
              variant="ghost"
              tone="neutral"
              iconName={collapsed ? "chevronRight" : "chevronDown"}
              aria-expanded={!collapsed}
              onClick={() => setCollapsed(!collapsed)}
            >
              {title} <span className={hint}>{count}</span>
            </Button>
          </th>
        </tr>
      )}
      {!collapsed && children}
    </tbody>
  );
};

export const ResultTable = ({
  settings,
  title,
  hasMore,
  columns,
  metric,
  titleFor,
  results,
  maximum,
  statusFor,
  onColumnsChange,
  renderColumnEditor,
  onEntityDbChange,
  fromType,
}: {
  title: string;
  hasMore: boolean;
  columns: BaseUrl[];
  metric?: BaseUrl;
  titleFor: (field: BaseUrl) => string;
  results: Result[];
  settings?: TableSettings;
  maximum?: number;
  statusFor: (
    item: Result["item"],
    field: BaseUrl,
  ) => ScheduleStatus | undefined;
  renderColumnEditor: (field: BaseUrl) => ReactNode;
  onColumnsChange?: (fields: BaseUrl[]) => void;
  onEntityDbChange: () => void;
  fromType?: BaseUrl;
}) => {
  const { pushToSlideStack } = useSlideStack();
  const { groupBy, sort } = settings ?? {};
  const groups = useMemo(
    () => groupTableRows(results, { groupBy, sort }),
    [results, groupBy, sort],
  );
  return (
    <Reorder items={columns} id={(field) => field} onChange={onColumnsChange}>
      <div
        className={cx(surface, css({ maxHeight: "[520px]", overflow: "auto" }))}
      >
        <table aria-label={title} className={table}>
          <thead>
            <tr>
              <th
                scope="col"
                aria-sort={
                  sort?.field === "entity" ? sort.direction : undefined
                }
              >
                Entity
              </th>
              {columns.map((field) => (
                <th
                  key={field}
                  scope="col"
                  aria-sort={sort?.field === field ? sort.direction : undefined}
                  data-numeric={field === metric}
                >
                  {onColumnsChange ? (
                    <EditableItem
                      column
                      id={field}
                      title={titleFor(field)}
                      edit={renderColumnEditor(field)}
                      onRemove={() =>
                        onColumnsChange(
                          columns.filter((item) => item !== field),
                        )
                      }
                    >
                      {titleFor(field)}
                    </EditableItem>
                  ) : (
                    titleFor(field)
                  )}
                </th>
              ))}
              {!onColumnsChange && <th aria-label="Open" />}
            </tr>
          </thead>
          {groups.map(({ key, value: groupValue, unit, rows }) => (
            <RowGroup
              key={JSON.stringify([groupBy, key])}
              title={
                groupBy
                  ? key
                    ? `${titleFor(groupBy)} · ${displayValue(groupValue, groupBy)} ${unit?.label ?? ""}`.trim()
                    : `No ${titleFor(groupBy)}`
                  : undefined
              }
              span={columns.length + (onColumnsChange ? 1 : 2)}
              count={rows.length}
            >
              {rows.map(({ item, label }) => (
                <tr
                  key={item.entityId}
                  data-link={!onColumnsChange}
                  onClick={
                    onColumnsChange
                      ? undefined
                      : () =>
                          pushToSlideStack({
                            kind: "entity",
                            itemId: item.entityId,
                            fromType,
                            onEntityDbChange,
                          })
                  }
                >
                  <td>
                    {onColumnsChange ? (
                      label
                    ) : (
                      <Button variant="link" tone="brand" size="sm">
                        {label}
                      </Button>
                    )}
                  </td>
                  {columns.map((field) => {
                    const value = item.properties[field];
                    const status = statusFor(item, field);
                    return (
                      <td key={field} data-numeric={field === metric}>
                        {field === metric &&
                          maximum !== undefined &&
                          maximum > 0 &&
                          typeof value === "number" &&
                          value >= 0 && (
                            <span
                              className={css({
                                display: "inline-block",
                                verticalAlign: "middle",
                                width: "[72px]",
                                height: "[6px]",
                                mr: "3",
                                borderRadius: "full",
                                overflow: "hidden",
                                bg: "bg.subtle",
                              })}
                            >
                              <span
                                className={css({
                                  display: "block",
                                  height: "full",
                                  bg: "status.info.bg.solid",
                                  borderRadius: "full",
                                })}
                                style={{ width: `${(100 * value) / maximum}%` }}
                              />
                            </span>
                          )}
                        {displayValue(value, field)}{" "}
                        {numericUnit(item, field)?.label}
                        {status && (
                          <>
                            <ScheduleChip status={status} />{" "}
                            <ScheduleNote status={status} />
                          </>
                        )}
                      </td>
                    );
                  })}
                  {!onColumnsChange && (
                    <td className={hint}>
                      <Icon name="arrowRight" size="xs" />
                    </td>
                  )}
                </tr>
              ))}
            </RowGroup>
          ))}
        </table>
        {!results.length && (
          <p className={cx(hint, css({ p: "4" }))} role="status">
            {hasMore
              ? "No matches yet. There are more results to check."
              : "No matching entities are visible to you."}
          </p>
        )}
      </div>
    </Reorder>
  );
};
