import { useState } from "react";

import { token } from "@hashintel/ds-helpers/tokens";

import { formInputSizes } from "../../util/form-shared";
import { SortMenu } from "./sort-menu";
import { type SortDirection } from "./sort-menu-util";

import type { Meta, StoryObj } from "@storybook/react-vite";
import type { DistributedOmit } from "type-fest";

type SortMenuProps = React.ComponentProps<typeof SortMenu>;

const meta = {
  title: "Components/SortMenu",
  component: SortMenu,
  args: {
    size: "sm",
    variant: "ghost",
    align: "left",
    searchable: false,
  },
} satisfies Meta;

export default meta;

type Story = StoryObj;

const sorters = [
  { name: "Name", sortKey: "name" },
  {
    name: "Created at",
    sortKey: "createdAt",
    directionsAvailable: "ascending",
  },
  {
    name: "Updated at",
    sortKey: "updatedAt",
    directionsAvailable: "descending",
  },
  {
    name: "Published at",
    sortKey: "publishedAt",
    defaultDirection: "DESCENDING",
  },
  { name: "Relevance", sortKey: "relevance", directionsAvailable: "none" },
  { name: "Entity count", sortKey: "entityCount", sortIcon: "numeric" },
  { name: "Priority", sortKey: "priority", sortIcon: "generic" },
  {
    name: "Aggregated cross-workspace entity type inheritance depth score",
    sortKey: "inheritanceDepthScore",
    directionsAvailable: "both",
  },
] as const;

type Key = (typeof sorters)[number]["sortKey"];
type Value = { sortKey: Key; direction: SortDirection };

const labelStyle = {
  fontSize: 13,
  color: "var(--colors-neutral-s80)",
} as const;

const Example = ({
  columnLabel,
  initialValue,
  containerMaxWidth,
  ...menuProps
}: DistributedOmit<Partial<SortMenuProps>, "items" | "value" | "onChange"> & {
  /** Shown above the menu; used for columns within a multi-example row */
  columnLabel?: string;
  initialValue?: Value;
  /** Wraps the menu in a max-width container to exercise trigger overflow */
  containerMaxWidth?: number;
}) => {
  const [value, setValue] = useState<Value | undefined>(initialValue);

  const menu = (
    <SortMenu<Key>
      {...menuProps}
      items={sorters}
      value={value}
      onChange={(sortKey, direction) => setValue({ sortKey, direction })}
    />
  );

  const content =
    containerMaxWidth === undefined ? (
      menu
    ) : (
      <div style={{ maxWidth: containerMaxWidth }}>{menu}</div>
    );

  if (columnLabel === undefined) {
    return content;
  }

  return (
    <div
      style={{
        display: "flex",
        flexDirection: "column",
        alignItems: "flex-start",
        gap: 8,
      }}
    >
      <span style={labelStyle}>{columnLabel}</span>
      {content}
    </div>
  );
};

// Each row is a (label cell, examples cell) pair in the story's 2-column
// grid, so the label column sizes to the widest label. Bottom-aligning
// keeps the row label level with the menu row even when the examples carry
// column labels above them.
const Row = ({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) => (
  <>
    <span style={{ ...labelStyle, paddingBottom: 6, textAlign: "right" }}>
      {label}
    </span>
    <div style={{ display: "flex", alignItems: "flex-end", gap: 24 }}>
      {children}
    </div>
  </>
);

const Grid = ({ children }: { children: React.ReactNode }) => (
  <div
    style={{
      display: "grid",
      gridTemplateColumns: "max-content max-content",
      columnGap: 10,
      rowGap: 24,
      alignItems: "end",
    }}
  >
    {children}
  </div>
);

export const Default: Story = {
  render: (args: Partial<SortMenuProps>) => (
    <Grid>
      <Row label="Default trigger">
        <Example {...args} columnLabel="No value selected" />
        <Example
          {...args}
          columnLabel="Bidirectional sort"
          initialValue={{ sortKey: "name", direction: "ASCENDING" }}
        />
        <Example
          {...args}
          columnLabel="Single-direction sort"
          initialValue={{ sortKey: "updatedAt", direction: "DESCENDING" }}
        />
        <Example
          {...args}
          columnLabel="Direction-less sort"
          initialValue={{ sortKey: "relevance", direction: "ASCENDING" }}
        />
        <Example
          {...args}
          columnLabel='sortIcon: "numeric"'
          initialValue={{ sortKey: "entityCount", direction: "ASCENDING" }}
        />
        <Example
          {...args}
          columnLabel='sortIcon: "generic"'
          initialValue={{ sortKey: "priority", direction: "ASCENDING" }}
        />
      </Row>
      <Row label="Icon trigger">
        <Example
          {...args}
          columnLabel="No value selected"
          renderTrigger="icon"
        />
        <Example
          {...args}
          columnLabel="Sort selected"
          renderTrigger="icon"
          initialValue={{ sortKey: "name", direction: "ASCENDING" }}
        />
      </Row>
      <Row label="Trigger variants">
        <Example
          {...args}
          columnLabel="Custom render"
          initialValue={{ sortKey: "name", direction: "ASCENDING" }}
          renderTrigger={(sorter, direction) => (
            <button
              type="button"
              style={{
                font: "inherit",
                padding: "4px 10px",
                borderRadius: token.var("radii.full"),
                border: "1px dashed var(--colors-neutral-s50)",
                background: "none",
                cursor: "pointer",
              }}
            >
              {sorter ? `Sorted by ${sorter.name}` : "Sort"}
              {direction ? (direction === "ASCENDING" ? " A-Z" : " Z-A") : null}
            </button>
          )}
        />
        <Example
          {...args}
          columnLabel='variant="solid"'
          variant="solid"
          initialValue={{ sortKey: "name", direction: "ASCENDING" }}
        />
        <Example
          {...args}
          columnLabel='tone="brand"'
          tone="brand"
          initialValue={{ sortKey: "name", direction: "ASCENDING" }}
        />
      </Row>
      <Row label="Searchable">
        <Example {...args} searchable />
      </Row>
      <Row label="Overflow">
        <Example
          {...args}
          initialValue={{
            sortKey: "inheritanceDepthScore",
            direction: "ASCENDING",
          }}
          containerMaxWidth={200}
        />
      </Row>
    </Grid>
  ),
};

export const Sizes: Story = {
  render: (args: Partial<SortMenuProps>) => (
    <Grid>
      <Row label="Default variant">
        {formInputSizes.map((size) => (
          <Example
            key={size}
            {...args}
            columnLabel={size}
            size={size}
            initialValue={{ sortKey: "name", direction: "ASCENDING" }}
          />
        ))}
      </Row>
      <Row label='align="right"'>
        {formInputSizes.map((size) => (
          <Example
            key={size}
            {...args}
            columnLabel={size}
            size={size}
            align="right"
            initialValue={{ sortKey: "name", direction: "ASCENDING" }}
          />
        ))}
      </Row>
    </Grid>
  ),
};
