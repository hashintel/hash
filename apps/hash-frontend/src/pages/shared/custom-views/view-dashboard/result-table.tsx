import { Button, Icon } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";

import { useSlideStack } from "../../slide-stack";
import { hint, surface } from "../styles";
import { displayValue } from "./display-value";
import { EditableItem, Reorder } from "./sortable";

import type { BaseUrl } from "@blockprotocol/type-system";
import type { HashEntity } from "@local/hash-graph-sdk/entity";
import type { ReactNode } from "react";

const table = css({
  width: "full",
  borderCollapse: "separate",
  borderSpacing: "0",
  textStyle: "sm",
  color: "fg.body",
  "& th, & td": { p: "3", textAlign: "left", verticalAlign: "middle" },
  "& th": {
    position: "sticky",
    top: "0",
    zIndex: "[1]",
    fontWeight: "medium",
    textStyle: "xs",
    color: "fg.muted",
    bg: "bgSolid.surface",
    whiteSpace: "nowrap",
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
export const ResultTable = ({
  title,
  hasMore,
  columns,
  metric,
  titleFor,
  results,
  maximum,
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
  results: { item: HashEntity; label: string }[];
  maximum?: number;
  renderColumnEditor: (field: BaseUrl) => ReactNode;
  onColumnsChange?: (fields: BaseUrl[]) => void;
  onEntityDbChange: () => void;
  fromType?: BaseUrl;
}) => {
  const { pushToSlideStack } = useSlideStack();
  return (
    <Reorder items={columns} id={(field) => field} onChange={onColumnsChange}>
      <div
        className={cx(surface, css({ maxHeight: "[520px]", overflow: "auto" }))}
      >
        <table aria-label={title} className={table}>
          <thead>
            <tr>
              <th scope="col">Entity</th>
              {columns.map((field) => (
                <th key={field} scope="col" data-numeric={field === metric}>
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
          <tbody>
            {results.map(({ item, label }) => (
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
                      {displayValue(value, field)}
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
          </tbody>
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
