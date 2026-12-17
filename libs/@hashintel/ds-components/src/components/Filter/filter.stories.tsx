import { useState } from "react";

import { ResizeExample } from "../../../docs/blocks/resize-example";
import { formInputSizes } from "../../util/form-shared";
import { Filter, type FilterOperator } from "./filter";
import { FilterGroup } from "./filter-group";

import type { ItemOrGroup } from "../../primitives/SelectableList/selectable-list";
import type { MultiSelectItem, SelectItem } from "../Select/select";
import type { FilterChange, FilterValue } from "./filter-util";
import type { Meta, StoryObj } from "@storybook/react-vite";
import type { DistributedOmit } from "type-fest";

const meta = {
  title: "Components/Filter",
  component: Filter,
  args: {
    size: "sm",
    disabled: false,
    autoFocus: false,
  },
} satisfies Meta;

export default meta;

type Story = StoryObj;

type FilterProps = React.ComponentProps<typeof Filter>;

// Threaded from story controls into every showcased chip; data props
// (property, operators, value) stay pinned by each scenario.
type FilterArgs = Partial<
  Pick<FilterProps, "size" | "disabled" | "autoFocus" | "errors">
>;

type KitchenSinkValues = {
  equals: string;
  matches: string;
  contains: string;
  equalsNum: number;
  gt: number;
  lt: number;
  true: null;
  false: null;
  between: [number, number, number];
  near: [number, number];
};

const operatorDescriptionStyle: React.CSSProperties = {
  color: "var(--colors-neutral-s60)",
  fontSize: "0.85em",
  marginLeft: 6,
};

const KitchenSinkOperators: Array<
  ItemOrGroup<FilterOperator<KitchenSinkValues>>
> = [
  {
    id: "text",
    label: "Text",
    items: [
      {
        key: "equals",
        label: "equals",
        input: { type: "string" },
      },
      {
        key: "matches",
        label: "matches",
        input: { type: "string", placeholder: "Regex", pattern: "/.*/" },
      },
      {
        key: "contains",
        label: "contains (min 5, max 10)",
        input: { type: "string", min: 5, max: 10 },
      },
    ],
  },
  {
    id: "number",
    label: "Number",
    items: [
      // A rich dropdown row (symbol + subtle English reading) with a
      // `renderSelectedItem` keeping the chip's operator segment to the
      // bare symbol.
      {
        key: "equalsNum",
        label: "=",
        renderItem: (
          <span>
            =<span style={operatorDescriptionStyle}>equal</span>
          </span>
        ),
        renderSelectedItem: "=",
        input: { type: "number" },
      },
      {
        key: "gt",
        label: "greater than (float, min 0, max 99999)",
        input: { type: "float", min: 0, max: 99999, placeholder: "Float" },
      },
      {
        key: "lt",
        label: "less than (int, step 10)",
        input: { type: "int", step: 10 },
      },
    ],
  },
  {
    id: "boolean",
    label: "Boolean",
    items: [
      { key: "true", label: "is true", input: null },
      { key: "false", label: "is false", input: null },
    ],
  },
  {
    id: "range",
    label: "Range",
    items: [
      {
        key: "between",
        label: "between",
        input: [
          { type: "int", min: 0, max: 100 },
          "-",
          { type: "int", min: 0, max: 100 },
          { iconName: "arrowRight" },
          { type: "int", min: 0, max: 100 },
        ],
      },
      {
        key: "near",
        label: "is near (float)",
        input: [
          { type: "float", min: -90, max: 90, placeholder: "Lat" },
          { type: "float", min: -180, max: 180, placeholder: "Lng" },
        ],
      },
    ],
  },
];

type LongContentValues = {
  alphabeticallyBetween: [string, string];
};

const LongContentOperators: Array<
  ItemOrGroup<FilterOperator<LongContentValues>>
> = [
  {
    key: "alphabeticallyBetween",
    label: "is somewhere alphabetically between",
    input: [{ type: "string" }, "and", { type: "string" }],
  },
];

type SingleOperatorValues = {
  contains: string;
};

const SingleOperatorOperators: Array<
  ItemOrGroup<FilterOperator<SingleOperatorValues>>
> = [{ key: "contains", label: "contains", input: { type: "string" } }];

type Status = "todo" | "inProgress" | "done";

type SelectValues = {
  is: Status;
  isAnyOf: string[];
  hasAllOf: string[];
  assignedTo: string;
  became: [Status, number];
  milestone: string;
};

const statusItems: Array<ItemOrGroup<SelectItem<Status>>> = [
  { value: "todo", text: "To do" },
  { value: "inProgress", text: "In progress" },
  { value: "done", text: "Done" },
];

const milestoneItems: Array<ItemOrGroup<SelectItem<string>>> = [
  {
    value: "q3-multiplayer",
    text: "Q3 2026 — Multiplayer canvas general availability (US and EU rollout)",
  },
  {
    value: "q4-automation",
    text: "Q4 2026 — Workflow automation and integration platform launch",
  },
];

const tagItems: Array<ItemOrGroup<MultiSelectItem<string>>> = [
  { value: "bug", text: "Bug" },
  { value: "feature", text: "Feature" },
  { value: "docs", text: "Docs" },
  { value: "infra", text: "Infra" },
  { value: "design", text: "Design" },
];

const loadTags = () =>
  new Promise<Array<ItemOrGroup<MultiSelectItem<string>>>>((resolve) => {
    setTimeout(() => {
      resolve(tagItems);
    }, 1500);
  });

const loadAssignees = () =>
  new Promise<Array<ItemOrGroup<SelectItem<string>>>>((resolve) => {
    setTimeout(() => {
      resolve([
        { value: "alex", text: "Alex" },
        { value: "jamie", text: "Jamie" },
        { value: "sam", text: "Sam" },
        { value: "robin", text: "Robin" },
      ]);
    }, 1500);
  });

const SelectOperators: Array<ItemOrGroup<FilterOperator<SelectValues>>> = [
  {
    key: "is",
    label: "is",
    input: { type: "select", items: statusItems },
  },
  {
    key: "isAnyOf",
    label: "is any of",
    input: {
      type: "select",
      multiple: true,
      items: tagItems,
      placeholder: "Tags…",
      searchable: true,
    },
  },
  {
    key: "hasAllOf",
    label: "has all of",
    input: {
      type: "select",
      multiple: true,
      // Async so the summary demonstrates the loading state: the committed
      // names (or "X selected") show until the option total is known.
      items: loadTags,
      placeholder: "Tags…",
      overflow: "summary",
    },
  },
  {
    key: "assignedTo",
    label: "is assigned to (async items)",
    input: {
      type: "select",
      items: loadAssignees,
      placeholder: "Anyone",
      searchable: true,
    },
  },
  {
    key: "became",
    label: "became",
    input: [
      { type: "select", items: statusItems },
      "within",
      { type: "int", min: 1, placeholder: "days" },
    ],
  },
  {
    key: "milestone",
    label: "is part of",
    input: { type: "select", items: milestoneItems },
  },
];

const noop = () => {};

const columnStyle: React.CSSProperties = {
  display: "flex",
  flexDirection: "column",
  gap: 12,
  alignItems: "flex-start",
  padding: 16,
};

const stateLabelStyle: React.CSSProperties = {
  fontSize: 12,
  color: "var(--colors-neutral-s60)",
  marginTop: 8,
};

const changeLogStyle: React.CSSProperties = {
  margin: 0,
  fontSize: 12,
  fontFamily: "monospace",
  color: "var(--colors-neutral-s80)",
};

/** Controlled harness: the Filter plus a log of onChange/onInput calls. */
const Demo = <ValueMap extends Record<string, unknown>>({
  initialValue = null,
  ...filterProps
}: DistributedOmit<
  React.ComponentProps<typeof Filter<ValueMap>>,
  "value" | "onChange" | "onInput"
> & {
  initialValue?: FilterValue<ValueMap> | null;
}) => {
  const [value, setValue] = useState<FilterValue<ValueMap> | null>(
    initialValue,
  );
  const [changes, setChanges] = useState<string[]>([]);
  const log = (entry: string) => {
    setChanges((previous) => [...previous.slice(-4), entry]);
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <Filter<ValueMap>
        removeable={{
          onRemove: () => {
            setValue(null);
            log("onRemove()");
          },
        }}
        {...filterProps}
        value={value}
        onChange={(...change: FilterChange<ValueMap>) => {
          const [key, nextValue] = change;
          setValue({ key, value: nextValue } as FilterValue<ValueMap>);
          log(`onChange(${JSON.stringify(key)}, ${JSON.stringify(nextValue)})`);
        }}
        onInput={(...change: FilterChange<ValueMap>) => {
          const [key, nextValue] = change;
          log(`onInput(${JSON.stringify(key)}, ${JSON.stringify(nextValue)})`);
        }}
      />
      <pre style={changeLogStyle}>
        {changes.length > 0 ? changes.join("\n") : "nothing fired yet"}
      </pre>
    </div>
  );
};

const KitchenSinkState = ({
  label,
  ...filterProps
}: { label: string } & Partial<
  React.ComponentProps<typeof Filter<KitchenSinkValues>>
>) => (
  <>
    <span style={stateLabelStyle}>{label}</span>
    <Filter<KitchenSinkValues>
      property="value"
      propertyLabel="Value"
      operators={KitchenSinkOperators}
      onChange={noop}
      removeable={{ onRemove: noop }}
      {...filterProps}
    />
  </>
);

type CollapsibleSelectValues = {
  locatedIn: string;
};

const regionItems: Array<ItemOrGroup<SelectItem<string>>> = [
  {
    value: "europe",
    text: "Europe",
    subItems: [
      { value: "berlin", text: "Berlin" },
      { value: "london", text: "London" },
    ],
  },
  {
    value: "americas",
    text: "Americas",
    subItems: [
      { value: "nyc", text: "New York" },
      { value: "sao-paulo", text: "São Paulo" },
    ],
  },
  { value: "remote", text: "Remote" },
];

/** Collapsible options in a select input: region folders reveal cities. */
const CollapsibleSelectDemo = (filterProps: FilterArgs) => {
  const [value, setValue] =
    useState<FilterValue<CollapsibleSelectValues> | null>({
      key: "locatedIn",
      value: "berlin",
    });
  return (
    <Filter<CollapsibleSelectValues>
      {...filterProps}
      property="location"
      propertyLabel="Location"
      operators={[
        {
          key: "locatedIn",
          label: "is in",
          input: { type: "select", items: regionItems },
        },
      ]}
      value={value}
      onChange={(...change: FilterChange<CollapsibleSelectValues>) => {
        const [key, nextValue] = change;
        setValue({ key, value: nextValue });
      }}
      removeable={{ onRemove: noop }}
    />
  );
};

const switchableProperties = [
  { id: "name", label: "Name" },
  { id: "age", label: "Age" },
  { id: "score", label: "Score" },
];

/** propertyMenu harness: the menu switches the chip to another property. */
const PropertyMenuDemo = (filterProps: FilterArgs) => {
  const [activeProperty, setActiveProperty] = useState({
    id: "name",
    label: "Name",
  });
  return (
    <Filter<KitchenSinkValues>
      {...filterProps}
      property={activeProperty.id}
      propertyLabel={activeProperty.label}
      operators={KitchenSinkOperators}
      value={{ key: "equals", value: "hello" }}
      onChange={noop}
      removeable={{ onRemove: noop }}
      propertyMenu={switchableProperties.map((entry) => ({
        id: entry.id,
        text: entry.label,
        selected: entry.id === activeProperty.id,
        selectedStyle: "tick",
        onClick: () => setActiveProperty(entry),
      }))}
    />
  );
};

/** propertyOnClick harness: counts clicks on the property segment. */
const PropertyClickDemo = (filterProps: FilterArgs) => {
  const [clicks, setClicks] = useState(0);
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <Filter<KitchenSinkValues>
        {...filterProps}
        property="value"
        propertyLabel="Value"
        operators={KitchenSinkOperators}
        value={{ key: "equals", value: "hello" }}
        onChange={noop}
        removeable={{ onRemove: noop }}
        propertyOnClick={() => setClicks((count) => count + 1)}
      />
      <pre style={changeLogStyle}>
        {clicks === 0
          ? "property not clicked yet"
          : `propertyOnClick fired ${clicks}×`}
      </pre>
    </div>
  );
};

export const Default: Story = {
  render: (args: FilterArgs) => (
    <div style={columnStyle}>
      <span style={stateLabelStyle}>empty</span>
      <Demo<KitchenSinkValues>
        {...args}
        property="value"
        propertyLabel="Value"
        operators={KitchenSinkOperators}
      />
      <KitchenSinkState
        {...args}
        label="operator selected, no value"
        value={{ key: "contains", value: null }}
      />
      <KitchenSinkState
        {...args}
        label="operator and value entered"
        value={{ key: "contains", value: "hello" }}
      />
      <KitchenSinkState
        {...args}
        label="range operator, no values"
        value={{ key: "between", value: null }}
      />
      <KitchenSinkState
        {...args}
        label="range operator, all values"
        value={{ key: "between", value: [10, 50, 90] }}
      />
      <KitchenSinkState
        {...args}
        label="two inputs, no separator"
        value={{ key: "near", value: [51.5074, -0.1278] }}
      />
      <span style={stateLabelStyle}>single operator, no value</span>
      <Filter<SingleOperatorValues>
        {...args}
        property="name"
        propertyLabel="Name"
        operators={SingleOperatorOperators}
        value={null}
        onChange={noop}
        removeable={{ onRemove: noop }}
      />
      <span style={stateLabelStyle}>single operator, with value</span>
      <Filter<SingleOperatorValues>
        {...args}
        property="name"
        propertyLabel="Name"
        operators={SingleOperatorOperators}
        value={{ key: "contains", value: "hello" }}
        onChange={noop}
        removeable={{ onRemove: noop }}
      />
      <span style={stateLabelStyle}>no operators</span>
      <Filter<Record<string, never>>
        {...args}
        property="archived"
        propertyLabel="Archived"
        operators={[]}
        onChange={noop}
        removeable={{ onRemove: noop }}
      />
      <span style={stateLabelStyle}>
        propertyMenu — the property segment opens a menu, here switching the
        property
      </span>
      <PropertyMenuDemo {...args} />
      <span style={stateLabelStyle}>
        propertyOnClick — the property segment is a plain button
      </span>
      <PropertyClickDemo {...args} />
      <span style={stateLabelStyle}>
        responsive, long content in a resizable container (drag the handle)
      </span>
      <ResizeExample width={320}>
        <Filter<LongContentValues>
          {...args}
          property="contactEmail"
          propertyLabel="Organization primary contact email address"
          operators={LongContentOperators}
          value={{
            key: "alphabeticallyBetween",
            value: [
              "aaron.alderman@extremely-long-organization-domain.example.com",
              "zachariah.zimmermann@extremely-long-organization-domain.example.com",
            ],
          }}
          onChange={noop}
          removeable={{ onRemove: noop }}
        />
      </ResizeExample>
      <KitchenSinkState
        {...args}
        label="not removeable"
        value={{ key: "equals", value: "fixed filter" }}
        removeable={false}
      />
      <KitchenSinkState
        {...args}
        label="disabled"
        value={{ key: "gt", value: 42 }}
        disabled
      />
      <KitchenSinkState
        {...args}
        label="with error"
        value={{ key: "gt", value: 420 }}
        errors={["Value must be less than 100"]}
      />
      <KitchenSinkState
        {...args}
        label="with multiple errors"
        value={{ key: "near", value: [200.1234, -300.5678] }}
        errors={[
          "Latitude must be between -90 and 90",
          "Longitude must be between -180 and 180",
        ]}
      />
    </div>
  ),
};

const SelectState = ({
  label,
  ...filterProps
}: { label: string } & Partial<
  React.ComponentProps<typeof Filter<SelectValues>>
>) => (
  <>
    <span style={stateLabelStyle}>{label}</span>
    <Filter<SelectValues>
      property="status"
      propertyLabel="Status"
      operators={SelectOperators}
      onChange={noop}
      removeable={{ onRemove: noop }}
      {...filterProps}
    />
  </>
);

export const Selects: Story = {
  render: (args: FilterArgs) => (
    <div style={columnStyle}>
      <span style={stateLabelStyle}>
        empty — single, multi (searchable), async and tuple select operators
      </span>
      <Demo<SelectValues>
        {...args}
        property="status"
        propertyLabel="Status"
        operators={SelectOperators}
      />
      <SelectState
        {...args}
        label="single select with value"
        value={{ key: "is", value: "inProgress" }}
      />
      <SelectState
        {...args}
        label="single select, no value"
        value={{ key: "is", value: null }}
      />
      <SelectState
        {...args}
        label="multi select with values"
        value={{ key: "isAnyOf", value: ["bug", "docs"] }}
      />
      <SelectState
        {...args}
        label='multi select, overflow="summary" — every option selected renders "any"'
        value={{
          key: "hasAllOf",
          value: ["bug", "feature", "docs", "infra", "design"],
        }}
      />
      <span style={stateLabelStyle}>
        multi select, overflow=&quot;summary&quot; in a resizable container —
        names fall back to &quot;x of y&quot; once they no longer fit
      </span>
      <ResizeExample width={320}>
        <Filter<SelectValues>
          {...args}
          property="status"
          propertyLabel="Status"
          operators={SelectOperators}
          value={{
            key: "hasAllOf",
            value: ["bug", "feature", "docs", "infra"],
          }}
          onChange={noop}
          removeable={{ onRemove: noop }}
        />
      </ResizeExample>
      <SelectState
        {...args}
        label="async items (1.5s), searchable — the committed value shows while options load"
        value={{ key: "assignedTo", value: "alex" }}
      />
      <SelectState
        {...args}
        label="select in a tuple with a number input"
        value={{ key: "became", value: ["done", 7] }}
      />
      <SelectState
        {...args}
        label="single select with a long value — the chip caps at 32ch and the value ellipsifies"
        value={{ key: "milestone", value: "q3-multiplayer" }}
      />
      <SelectState
        {...args}
        label="disabled"
        value={{ key: "is", value: "done" }}
        disabled
      />
      <span style={stateLabelStyle}>
        collapsible options — region folders reveal cities, the selection's
        ancestors open with the dropdown
      </span>
      <CollapsibleSelectDemo {...args} />
    </div>
  ),
};

type GroupEntry = { id: number; propertyLabel: string } & (
  | { operators: "kitchenSink"; value: FilterValue<KitchenSinkValues> | null }
  | { operators: "select"; value: FilterValue<SelectValues> | null }
);

const groupProperties: Array<
  Pick<GroupEntry, "propertyLabel"> & { operators: GroupEntry["operators"] }
> = [
  { propertyLabel: "Name", operators: "kitchenSink" },
  { propertyLabel: "Age", operators: "kitchenSink" },
  { propertyLabel: "Status", operators: "select" },
  { propertyLabel: "Score", operators: "kitchenSink" },
  { propertyLabel: "Tags", operators: "select" },
];

/** Stateful harness: filters can be added, edited, removed and cleared. */
const GroupDemo = ({
  dismissAbandoned = false,
  ...filterProps
}: FilterArgs & {
  /** Passed through to the FilterGroup. */
  dismissAbandoned?: boolean;
}) => {
  const [filters, setFilters] = useState<GroupEntry[]>([
    {
      id: 1,
      propertyLabel: "Name",
      operators: "kitchenSink",
      value: { key: "contains", value: "alexander" },
    },
    {
      id: 2,
      propertyLabel: "Status",
      operators: "select",
      value: { key: "is", value: "inProgress" },
    },
    {
      id: 3,
      propertyLabel: "Age",
      operators: "kitchenSink",
      value: { key: "between", value: [18, 45, 65] },
    },
    {
      id: 4,
      propertyLabel: "Tags",
      operators: "select",
      value: { key: "isAnyOf", value: ["bug", "docs"] },
    },
    {
      id: 5,
      propertyLabel: "Active",
      operators: "kitchenSink",
      value: { key: "true", value: null },
    },
  ]);

  const addFilter = () => {
    setFilters((previous) => {
      const id = Math.max(0, ...previous.map((entry) => entry.id)) + 1;
      const template = groupProperties[(id - 1) % groupProperties.length] ?? {
        propertyLabel: "Value",
        operators: "kitchenSink" as const,
      };
      return [...previous, { id, ...template, value: null }];
    });
  };

  const removeFilter = (id: number) => {
    setFilters((previous) => previous.filter((entry) => entry.id !== id));
  };

  return (
    <ResizeExample width={560}>
      <FilterGroup dismissAbandoned={dismissAbandoned}>
        {filters.map((filter) =>
          filter.operators === "select" ? (
            <Filter<SelectValues>
              key={filter.id}
              {...filterProps}
              property={`property-${filter.id}`}
              propertyLabel={filter.propertyLabel}
              operators={SelectOperators}
              value={filter.value}
              onChange={(...change: FilterChange<SelectValues>) => {
                const [key, nextValue] = change;
                const value = {
                  key,
                  value: nextValue,
                } as FilterValue<SelectValues>;
                setFilters((previous) =>
                  previous.map((entry) =>
                    entry.id === filter.id ? { ...filter, value } : entry,
                  ),
                );
              }}
              removeable={{ onRemove: () => removeFilter(filter.id) }}
            />
          ) : (
            <Filter<KitchenSinkValues>
              key={filter.id}
              {...filterProps}
              property={`property-${filter.id}`}
              propertyLabel={filter.propertyLabel}
              operators={KitchenSinkOperators}
              value={filter.value}
              onChange={(...change: FilterChange<KitchenSinkValues>) => {
                const [key, nextValue] = change;
                const value = {
                  key,
                  value: nextValue,
                } as FilterValue<KitchenSinkValues>;
                setFilters((previous) =>
                  previous.map((entry) =>
                    entry.id === filter.id ? { ...filter, value } : entry,
                  ),
                );
              }}
              removeable={{ onRemove: () => removeFilter(filter.id) }}
            />
          ),
        )}
        <FilterGroup.AddFilter onClick={addFilter} />
        <FilterGroup.ClearFilters
          disabled={filters.length === 0}
          onClick={() => setFilters([])}
        />
      </FilterGroup>
    </ResizeExample>
  );
};

export const Group: Story = {
  render: (args: FilterArgs) => (
    <div style={columnStyle}>
      <GroupDemo {...args} />
      <span style={stateLabelStyle}>add button contents</span>
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <FilterGroup.AddFilter onClick={noop} />
        <FilterGroup.AddFilter renderAs="plusLabel" onClick={noop} />
        <FilterGroup.AddFilter renderAs="filterIcon" onClick={noop} />
      </div>
      <span style={stateLabelStyle}>
        dismissAbandoned: the group below sets `dismissAbandoned`. Leave a chip
        incomplete — no operator, or any input empty (including emptying an
        input of one of the pre-filled chips) — then click or focus outside the
        group: after 1s every incomplete chip fades out over 2s and removes
        itself. Interacting with anything in the group — any chip and its
        dropdowns, the buttons — rescues them. Complete chips and input-less
        ones (&quot;is true&quot;) are never dismissed.
      </span>
      <GroupDemo {...args} dismissAbandoned />
    </div>
  ),
};

export const Sizes: Story = {
  render: (args: FilterArgs) => (
    <div style={columnStyle}>
      {formInputSizes.map((size) => (
        <div
          key={size}
          style={{ display: "flex", gap: 8, alignItems: "center" }}
        >
          <span
            style={{
              width: 32,
              fontSize: 12,
              color: "var(--colors-neutral-s60)",
            }}
          >
            {size}
          </span>
          <Filter<KitchenSinkValues>
            {...args}
            property="value"
            propertyLabel="Value"
            operators={KitchenSinkOperators}
            value={{ key: "between", value: [10, 50, 90] }}
            onChange={noop}
            size={size}
            removeable={{ onRemove: noop }}
          />
        </div>
      ))}
    </div>
  ),
};
