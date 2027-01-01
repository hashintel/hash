import { useState } from "react";

import {
  Filter,
  FilterGroup,
  Menu,
  SelectableListSearch,
} from "@hashintel/ds-components";
import { payloadKindSchemas } from "@local/hash-isomorphic-utils/flows/payload-schemas";

import { InputField } from "./input-field";
import { addButton } from "./shared/add-button";
import { ConditionRows, UnreadableCondition } from "./shared/condition-rows";
import { useRowKeys } from "./shared/use-row-keys";

import type {
  FilterChange,
  FilterValue,
  MenuItem,
} from "@hashintel/ds-components";
import type {
  PersonAttributeCondition,
  PersonCondition,
  PersonFilter,
  PersonSegmentCondition,
} from "@local/hash-isomorphic-utils/flows/person-filter";
import type { ComponentProps } from "react";

type AttributeValues = {
  equals: string;
  notEquals: string;
  exists: null;
  notExists: null;
};

type SegmentValues = Record<PersonSegmentCondition["operator"], number>;

/** A row picked under Add filter, before its chip has a complete condition. */
type NewRow = { kind: "attribute"; attribute: string } | { kind: "segment" };

const emptyFilter: PersonFilter = { match: "all", conditions: [] };

/** A condition on an attribute, which Customer.io compares as text. Commits once its value is complete. */
const AttributeFilter = ({
  rowKey,
  attribute,
  condition,
  autoFocus,
  onCommit,
  onRemove,
}: {
  rowKey: string;
  attribute: string;
  condition: PersonAttributeCondition | undefined;
  autoFocus: boolean;
  /** Called with `null` when the value is cleared. */
  onCommit: (condition: PersonAttributeCondition | null) => void;
  onRemove: () => void;
}) => {
  const commit = (...[operator, value]: FilterChange<AttributeValues>) => {
    if (operator === "exists" || operator === "notExists") {
      onCommit({ kind: "attribute", attribute, operator });
    } else {
      onCommit(
        value === null || value === ""
          ? null
          : { kind: "attribute", attribute, operator, value },
      );
    }
  };

  const value: FilterValue<AttributeValues> | null = !condition
    ? null
    : "value" in condition
      ? { key: condition.operator, value: condition.value }
      : { key: condition.operator, value: null };

  return (
    <Filter<AttributeValues>
      property={rowKey}
      propertyLabel={attribute}
      operators={[
        {
          key: "equals",
          label: "equals",
          input: { type: "string", placeholder: "Text" },
        },
        {
          key: "notEquals",
          label: "does not equal",
          input: { type: "string", placeholder: "Text" },
        },
        { key: "exists", label: "exists", input: null },
        { key: "notExists", label: "does not exist", input: null },
      ]}
      value={value}
      autoFocus={autoFocus}
      removeable={{ onRemove }}
      onChange={commit}
    />
  );
};

/** A condition on being in a saved segment, by its ID. Commits once the ID is given. */
const SegmentFilter = ({
  rowKey,
  condition,
  autoFocus,
  onCommit,
  onRemove,
}: {
  rowKey: string;
  condition: PersonSegmentCondition | undefined;
  autoFocus: boolean;
  onCommit: (condition: PersonSegmentCondition | null) => void;
  onRemove: () => void;
}) => {
  const [invalid, setInvalid] = useState(false);
  return (
    <Filter<SegmentValues>
      property={rowKey}
      propertyLabel="Person"
      errors={
        invalid
          ? ["Enter a positive whole number for the segment ID."]
          : undefined
      }
      operators={(["inSegment", "notInSegment"] as const).map((operator) => ({
        key: operator,
        label: operator === "inSegment" ? "in segment" : "not in segment",
        input: { type: "int", placeholder: "Segment ID", min: 1 },
      }))}
      value={
        condition
          ? { key: condition.operator, value: condition.segmentId }
          : null
      }
      autoFocus={autoFocus}
      removeable={{ onRemove }}
      onChange={(operator, segmentId) => {
        if (
          segmentId === null ||
          !Number.isSafeInteger(segmentId) ||
          segmentId < 1
        ) {
          setInvalid(true);
          return;
        }
        setInvalid(false);
        onCommit({ kind: "segment", segmentId, operator });
      }}
    />
  );
};

/**
 * Add filter's menu: an attribute, named by what is typed in its search, as Customer.io's attributes can't be listed
 * here, or a segment.
 */
const AddConditionMenu = ({ onPick }: { onPick: (row: NewRow) => void }) => {
  const [query, setQuery] = useState("");
  const attribute = query.trim();

  const items: MenuItem[] = [
    attribute === ""
      ? {
          id: "attribute",
          text: "Type an attribute's name",
          icon: "text",
          disabled: true,
          onClick: () => {},
        }
      : {
          id: "attribute",
          text: `Attribute "${attribute}"`,
          icon: "text",
          onClick: () => onPick({ kind: "attribute", attribute }),
        },
    {
      id: "segment",
      text: "In a segment",
      icon: "layer",
      onClick: () => onPick({ kind: "segment" }),
    },
  ];

  return (
    <Menu
      items={items}
      header={
        <SelectableListSearch
          value={query}
          onChange={setQuery}
          placeholder="Attribute name, e.g. lead_tier"
          aria-label="Attribute name"
        />
      }
      onOpen={(open) => {
        if (!open) {
          setQuery("");
        }
      }}
      trigger={
        <FilterGroup.AddFilter renderAs="plusLabel" className={addButton} />
      }
    />
  );
};

/**
 * Find people's conditions, as rows joined by one "and" or "or": each on an attribute, or on a segment. Each change
 * saves the whole filter; a filter the rows can't show is read-only, as it runs.
 */
export const PersonFilterField = (props: ComponentProps<typeof InputField>) => {
  const { editor, stepId, input, source, problems } = props;

  /* Set from picking under Add filter until the row is complete. */
  const [newRow, setNewRow] = useState<NewRow>();
  const { getRowKey, forgetRowKey } = useRowKeys();

  if (source && source.kind !== "constant") {
    return <InputField {...props} />;
  }

  const errors = problems.map(({ code, message }) =>
    code === "missingInput" ? "Required" : message,
  );

  const parsed = source
    ? source.payload.kind === "PersonFilter"
      ? payloadKindSchemas.PersonFilter.safeParse(source.payload.value)
      : null
    : { success: true as const, data: emptyFilter };

  if (!parsed?.success) {
    return (
      <UnreadableCondition
        label="Conditions"
        value={source?.payload.value}
        note="These conditions can't be shown here, so they can't be changed. The step searches with them as they are."
        resetLabel="Choose new conditions"
        errors={errors}
        onReset={() => editor.setInputSource(stepId, input.name, null)}
      />
    );
  }

  const filter = parsed.data;

  const save = (next: PersonFilter) =>
    editor.setInputSource(
      stepId,
      input.name,
      next.conditions.length === 0
        ? null
        : { kind: "constant", payload: { kind: "PersonFilter", value: next } },
    );

  const rows: (PersonCondition | NewRow)[] = [
    ...filter.conditions,
    ...(newRow ? [newRow] : []),
  ];

  const commitRow = (index: number, condition: PersonCondition | null) => {
    if (index === filter.conditions.length) {
      if (condition) {
        setNewRow(undefined);
        save({ ...filter, conditions: [...filter.conditions, condition] });
      }
      return;
    }

    if (!condition) {
      forgetRowKey(index, rows.length);
    }

    save({
      ...filter,
      conditions: condition
        ? filter.conditions.with(index, condition)
        : filter.conditions.toSpliced(index, 1),
    });
  };

  const removeRow = (index: number) => {
    forgetRowKey(index, rows.length);

    if (index === filter.conditions.length) {
      setNewRow(undefined);
    } else {
      save({ ...filter, conditions: filter.conditions.toSpliced(index, 1) });
    }
  };

  return (
    <ConditionRows
      required={input.required}
      rows={rows.map((row, index) => {
        const shared = {
          rowKey: `person-condition-${getRowKey(index)}`,
          autoFocus: !("operator" in row),
          onCommit: (next: PersonCondition | null) => commitRow(index, next),
          onRemove: () => removeRow(index),
        };

        return {
          key: getRowKey(index),
          chip:
            row.kind === "attribute" ? (
              <AttributeFilter
                {...shared}
                attribute={row.attribute}
                condition={"operator" in row ? row : undefined}
              />
            ) : (
              <SegmentFilter
                {...shared}
                condition={"operator" in row ? row : undefined}
              />
            ),
        };
      })}
      join={filter.match}
      add={newRow ? null : <AddConditionMenu onPick={setNewRow} />}
      errors={errors}
      onJoinChange={(match) => save({ ...filter, match })}
    />
  );
};
