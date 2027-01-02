import { useId } from "react";

import { Select, SortMenu } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { hint, row } from "../styles";

import type { Editing } from "../editing-dashboard";
import type { TableSettings } from "../model";
import type { BaseUrl } from "@blockprotocol/type-system";

export const TableControls = ({
  settings = {},
  editing,
  titleFor,
  onChange,
}: {
  settings?: TableSettings;
  editing?: Editing;
  titleFor: (field: BaseUrl) => string;
  onChange: (settings: TableSettings) => void;
}) => {
  const groupId = useId();
  const { sort, groupBy } = settings;
  const field = sort?.field ?? "entity";
  const descending = sort?.direction === "descending";
  if (!editing) {
    return sort ? (
      <span className={hint}>
        Sorted by {field === "entity" ? "Entity" : titleFor(field)}{" "}
        {descending ? "↓" : "↑"}
      </span>
    ) : null;
  }

  const fields = new Map(
    editing.columns.map(({ url, numeric }) => [url, numeric]),
  );
  for (const selected of [field, groupBy]) {
    if (selected && selected !== "entity" && !fields.has(selected)) {
      fields.set(selected, false);
    }
  }
  const options = Array.from(fields, ([url, numeric]) => ({
    url,
    numeric,
    title: titleFor(url),
  }));
  return (
    <div className={row}>
      <span className={hint}>Sort by</span>
      <SortMenu<BaseUrl | "entity">
        aria-label="Sort table by"
        variant="subtle"
        searchable={options.length > 10}
        items={[
          { sortKey: "entity", name: "Entity" },
          ...options.map(({ url, title, numeric }) => ({
            sortKey: url,
            name: title,
            sortIcon: numeric
              ? ("numeric" as const)
              : ("alphabetical" as const),
          })),
        ]}
        value={{
          sortKey: field,
          direction: descending ? "DESCENDING" : "ASCENDING",
        }}
        onChange={(key, direction) =>
          onChange({
            ...settings,
            sort: {
              field: key,
              direction: direction === "ASCENDING" ? "ascending" : "descending",
            },
          })
        }
      />
      <label className={hint} htmlFor={groupId}>
        Group by
      </label>
      <div className={css({ width: "[180px]", maxWidth: "full" })}>
        <Select<BaseUrl | "none">
          size="sm"
          width="fullWidth"
          required
          searchable={options.length > 10}
          htmlForId={groupId}
          value={groupBy ?? "none"}
          items={[
            { value: "none", text: "No grouping" },
            ...options.map(({ url, title }) => ({ value: url, text: title })),
          ]}
          onChange={(value) =>
            onChange({
              ...settings,
              groupBy: value === "none" ? undefined : value,
            })
          }
        />
      </div>
    </div>
  );
};
