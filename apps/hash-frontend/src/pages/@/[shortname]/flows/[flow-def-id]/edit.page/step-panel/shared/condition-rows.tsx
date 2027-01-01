import { useState } from "react";

import {
  Button,
  FilterGroup,
  Form,
  Menu,
  Select,
  SelectableListSearch,
  TextArea,
} from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { addButton } from "./add-button";

import type { IconName, MenuItem } from "@hashintel/ds-components";
import type { ReactElement, ReactNode } from "react";

export type Join = "all" | "any";

const joinWords: Record<Join, string> = { all: "and", any: "or" };

/* A chip fills its line, its value taking what the property and operator leave, so the rows' ends line up. */
const chipGroup = css({
  width: "full",
  "& [data-property]": { width: "full" },
  "& [data-part='input-slot']": { flex: "1", maxWidth: "[none]" },
  "& [data-part='input-slot'] > *, & [data-part='input-slot'] :has([data-part='trigger'])":
    { flex: "1", minWidth: "0" },
  "& [data-part='input-slot'] :is(input, [data-part='trigger'])": {
    width: "full",
    maxWidth: "[none]",
  },
  "& [data-property]:not(:has([data-part='input-slot'])) > [data-part='trigger']":
    { flexGrow: "1" },
});
const chipLine = css({ width: "full", minWidth: "0" });
/* Closer than fields are, so one condition reads as a group. `&&&&` outranks the section's own spacing. */
const laterRow = css({ "&&&&": { marginTop: "2" } });
/* On the button only, so the menu's words stay lower case. */
const joinSelect = css({
  "& [data-part='trigger']": { textTransform: "uppercase" },
});
/* Lines the add button's icon up with the rows' edge. */
const addLine = css({ display: "flex", marginLeft: "-2.5" });
const note = css({ textStyle: "sm", color: "fg.subtle" });
const unreadable = css({
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: "2",
});

/**
 * A condition's rows: "Where" above the first chip, the "and" or "or" every row shares above each later one, and the
 * add button last. Without a row, "Where" shows only on a condition the step needs.
 */
export const ConditionRows = ({
  rows,
  join,
  required,
  add,
  errors,
  onJoinChange,
}: {
  /** Each chip, by a key kept for its row. */
  rows: { key: string | number; chip: ReactNode }[];
  join: Join;
  /** Whether the step needs a condition. */
  required?: boolean;
  /** The add button, or `null` when no row can be added. */
  add: ReactNode;
  errors: string[];
  onJoinChange: (join: Join) => void;
}) => {
  const joinLabel = (
    <Select<Join>
      size="sm"
      width="fitContent"
      className={joinSelect}
      required
      items={[
        { value: "all", text: joinWords.all },
        { value: "any", text: joinWords.any },
      ]}
      value={join}
      aria-label="Join conditions with"
      onChange={onJoinChange}
    />
  );

  const fieldErrors = errors.length > 0 ? errors : undefined;

  return (
    <>
      {rows.map((row, index) => (
        <Form.Field
          size="sm"
          key={row.key}
          as="legend"
          className={index === 0 ? undefined : laterRow}
          label={index === 0 ? "Where" : joinLabel}
          required={required && index === 0}
          errors={
            add === null && index === rows.length - 1 ? fieldErrors : undefined
          }
        >
          {/* A group of its own, so a chip left without a value is dismissed when focus leaves its row. */}
          <FilterGroup dismissAbandoned className={chipGroup}>
            <div className={chipLine}>{row.chip}</div>
          </FilterGroup>
        </Form.Field>
      ))}
      {add !== null && (
        <Form.Field
          size="sm"
          as="legend"
          className={rows.length === 0 ? undefined : laterRow}
          label="Where"
          hideLabel={rows.length > 0 || !required}
          required={required && rows.length === 0}
          errors={fieldErrors}
        >
          <div className={addLine}>{add}</div>
        </Form.Field>
      )}
    </>
  );
};

/** Add filter's menu: what a new row can check, with a search. */
export const AddFilterMenu = <Option extends { key: string; title: string }>({
  options,
  getIcon,
  emptyText,
  trigger = (
    <FilterGroup.AddFilter renderAs="plusLabel" className={addButton} />
  ),
  onPick,
}: {
  options: Option[];
  getIcon: (option: Option) => IconName;
  /** Shown when there's nothing to check. */
  emptyText: string;
  /** What opens the menu, Add filter unless given. */
  trigger?: ReactElement;
  onPick: (option: Option) => void;
}) => {
  const [query, setQuery] = useState("");

  const matching = options.filter(({ title }) =>
    title.toLowerCase().includes(query.toLowerCase()),
  );

  const items: MenuItem[] =
    matching.length > 0
      ? matching.map((option) => ({
          id: option.key,
          text: option.title,
          icon: getIcon(option),
          onClick: () => onPick(option),
        }))
      : [
          {
            id: "none",
            text: options.length === 0 ? emptyText : "No matching properties",
            disabled: true,
            onClick: () => {},
          },
        ];

  return (
    <Menu
      items={items}
      header={
        <SelectableListSearch
          value={query}
          onChange={setQuery}
          placeholder="Search properties"
          aria-label="Search properties"
        />
      }
      onOpen={(open) => {
        if (!open) {
          setQuery("");
        }
      }}
      trigger={trigger}
    />
  );
};

/** A saved value the builder can't show, read-only as it runs, with a button to start a new one. */
export const UnreadableCondition = ({
  label,
  value,
  note: noteText,
  resetLabel,
  errors,
  onReset,
}: {
  label: string;
  value: unknown;
  note: string;
  resetLabel: string;
  errors: string[];
  onReset: () => void;
}) => (
  <Form.Field
    size="sm"
    layout="inline"
    label={label}
    errors={errors.length > 0 ? errors : undefined}
  >
    <div className={unreadable}>
      <span className={note}>{noteText}</span>
      <TextArea
        size="sm"
        readonly
        value={JSON.stringify(value)}
        aria-label={label}
        onChange={() => {}}
      />
      <Button size="sm" variant="subtle" onClick={onReset}>
        {resetLabel}
      </Button>
    </div>
  </Form.Field>
);
