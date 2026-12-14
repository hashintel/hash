import { Fragment, useState } from "react";

import { css } from "@hashintel/ds-helpers/css";

import { formInputSizes } from "../../util/form-shared";
import { Button } from "../Button/button";
import { Dialog } from "../Dialog/dialog";
import { Combobox } from "./combobox";
import { MultipleDemo } from "./multi-combobox.story";

import type { ItemOrGroup } from "../../primitives/SelectableList/selectable-list";
import type { ComboboxItem, ComboboxProps } from "./combobox";
import type { MultiComboboxProps } from "./multi-combobox.story";
import type { Meta, StoryObj } from "@storybook/react-vite";

const alignments = [
  "left",
  "center",
  "right",
] as const satisfies readonly NonNullable<ComboboxProps["align"]>[];

// Every example's items: ungrouped fruits, a labelled group, and a group of
// stateful options labelled after their state. The fruits and vegetables
// keep the highlight default; the custom-render item is drawn by
// renderSampleItem.
const sampleItems: Array<ItemOrGroup<ComboboxItem>> = [
  { value: "fig", text: "Fig" },
  { value: "grape", text: "Grape" },
  { value: "apple", text: "Apple" },
  { value: "banana", text: "Banana" },
  {
    id: "vegetables",
    label: "Vegetables",
    items: [
      { value: "carrot", text: "Carrot" },
      { value: "leek", text: "Leek" },
      { value: "radish", text: "Radish" },
    ],
  },
  {
    id: "item-states",
    label: "Item states & styles",
    items: [
      { value: "tick-item", text: "Tick item", selectedStyle: "tick" },
      {
        value: "checkbox-item",
        text: "Checkbox item",
        selectedStyle: "checkbox",
      },
      { value: "disabled-item", text: "Disabled item", disabled: true },
      { value: "custom-render-item", text: "Custom render item" },
    ],
  },
];

const treeItems: Array<ItemOrGroup<ComboboxItem>> = [
  {
    value: "fruit",
    text: "Fruit",
    subItems: [
      { value: "apple", text: "Apple" },
      { value: "banana", text: "Banana" },
      {
        value: "berries",
        text: "Berries",
        subItems: [
          { value: "strawberry", text: "Strawberry" },
          { value: "blueberry", text: "Blueberry" },
        ],
      },
    ],
  },
  {
    value: "vegetables",
    text: "Vegetables",
    subItems: [
      { value: "carrot", text: "Carrot" },
      { value: "potato", text: "Potato" },
    ],
  },
  { value: "water", text: "Water" },
];

const sampleItemText = (value: string): string => {
  for (const entry of sampleItems) {
    if ("items" in entry) {
      const found = entry.items.find((option) => option.value === value);
      if (found) {
        return found.text;
      }
    } else if (entry.value === value) {
      return entry.text;
    }
  }
  return value;
};

const renderSampleItem = (value: string): React.ReactNode =>
  value === "custom-render-item" ? (
    <span>
      <span style={{ marginRight: 6 }} aria-hidden="true">
        🎨
      </span>
      Custom render item
    </span>
  ) : (
    sampleItemText(value)
  );

const colorItems: ComboboxItem[] = [
  { value: "red", text: "Red" },
  { value: "green", text: "Green" },
  { value: "blue", text: "Blue" },
  { value: "orange", text: "Orange" },
];

const findColorText = (value: string): string =>
  colorItems.find((option) => option.value === value)?.text ?? value;

const ColorSwatch = ({ value }: { value: string }) => (
  <span
    aria-hidden="true"
    style={{
      display: "inline-block",
      width: 10,
      height: 10,
      borderRadius: "50%",
      background: value,
      flexShrink: 0,
    }}
  />
);

const renderColorItem = (value: string): React.ReactNode => (
  <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
    <ColorSwatch value={value} />
    {findColorText(value)}
  </span>
);

const renderColorSelected = (value: string): React.ReactNode => (
  <span style={{ display: "flex", alignItems: "center", gap: 8 }}>
    <ColorSwatch value={value} />
    <span style={{ fontWeight: 600 }}>{findColorText(value)}</span>
  </span>
);

const renderNoMatchMessage = (input: string): React.ReactNode => (
  <span>
    No fruit called <strong>“{input}”</strong>
  </span>
);

// The TextInput kitchen sink: prefix + suffix + loading. Single comboboxes
// are clearable whenever they are not required; multiple ones opt in.
const kitchenSinkProps = {
  loading: true,
  prefix: { iconName: "search" },
  suffix: { text: "kg" },
} satisfies Partial<ComboboxProps>;

const sectionStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "[32px]",
  background: "neutral.s10",
});

const groupStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "[12px]",
  maxWidth: "[360px]",
});

const rowStyle = css({
  display: "flex",
  gap: "[12px]",
});

const cellStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "[4px]",
  width: "[220px]",
});

const headingStyle: React.CSSProperties = {
  fontSize: 14,
  fontWeight: 600,
  textTransform: "capitalize",
  margin: 0,
};

const subheadingStyle: React.CSSProperties = {
  fontSize: 12,
  fontWeight: 500,
  color: "var(--colors-neutral-s80)",
};

// The single, no-new-values arm of the props union, which scopes `value` and
// `onChange` to the items' values (or null/undefined while nothing is
// committed).
type SingleComboboxProps = Extract<
  ComboboxProps,
  { multiple?: false; allowNewValue?: false; required?: false }
>;

// `allowNewValue` truthy switches the union to the any-string arm.
type AllowNewValue = NonNullable<
  Exclude<ComboboxProps["allowNewValue"], boolean> | true
>;

type ControlledProps = Omit<SingleComboboxProps, "value" | "onChange"> & {
  value?: string;
};

/**
 * The controls-panel args threaded through the demo helpers. Stories spread
 * these first, so pinned props deliberately ignore the control; `multiple` and
 * `allowNewValue` are excluded because each helper pins its own mode.
 */
type ControlArgs = Partial<Omit<ControlledProps, "allowNewValue" | "multiple">>;

const Controlled = ({ value: initialValue, ...props }: ControlledProps) => {
  const [value, setValue] = useState<string | null>(initialValue ?? null);
  return (
    <Combobox
      items={sampleItems}
      renderItem={renderSampleItem}
      {...props}
      value={value}
      onChange={setValue}
    />
  );
};

const ControlledNewValue = ({
  value: initialValue,
  allowNewValue = true,
  ...props
}: Omit<ControlledProps, "allowNewValue"> & {
  allowNewValue?: AllowNewValue;
}) => {
  const [value, setValue] = useState<string>(initialValue ?? "");
  return (
    <Combobox
      items={sampleItems}
      renderItem={renderSampleItem}
      {...props}
      allowNewValue={allowNewValue}
      value={value}
      onChange={(next) => setValue(next)}
    />
  );
};

const DialogExample = (args: ControlArgs) => {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>Open dialog</Button>
      {open ? (
        <Dialog onClose={() => setOpen(false)}>
          <Dialog.Body>
            <Controlled {...args} placeholder="Pick a fruit…" />
          </Dialog.Body>
        </Dialog>
      ) : null}
    </>
  );
};

const meta = {
  title: "Components/Combobox",
  component: Combobox,
  args: {
    variant: "default",
    align: "left",
    size: "md",
    width: "fullWidth",
    filterAlgorithm: "contains",
  },
} satisfies Meta;

export default meta;

type Story = StoryObj;

// A required combobox opts into clearing with `clearable`. It stays
// required: once cleared it is empty, so this example passes `invalid` to
// show that.
const RequiredClearableCombobox = () => {
  const [value, setValue] = useState<string | null | undefined>("apple");
  return (
    <Combobox
      items={sampleItems}
      renderItem={renderSampleItem}
      required
      clearable
      invalid={value == null}
      placeholder="Pick a fruit…"
      value={value}
      onChange={setValue}
    />
  );
};

export const Default: Story = {
  render: (args: ControlArgs) => (
    <div className={sectionStyle}>
      <div className={groupStyle}>
        <h3 style={headingStyle}>No value</h3>
        <Controlled {...args} placeholder="Pick a fruit…" />
        <h3 style={headingStyle}>Value</h3>
        <Controlled {...args} value="banana" />
        <h3 style={headingStyle}>Disabled</h3>
        <Controlled {...args} value="banana" disabled />
        <h3 style={headingStyle}>Invalid</h3>
        <Controlled {...args} value="banana" invalid />
        <h3 style={headingStyle}>Kitchen sink</h3>
        <Controlled {...args} value="banana" {...kitchenSinkProps} />
        <h3 style={headingStyle}>Readonly (kitchen sink)</h3>
        <Controlled {...args} value="banana" {...kitchenSinkProps} readonly />
        <h3 style={headingStyle}>Subtle (kitchen sink)</h3>
        <Controlled
          {...args}
          value="banana"
          {...kitchenSinkProps}
          variant="subtle"
        />
        <h3 style={headingStyle}>Custom render</h3>
        <Controlled
          {...args}
          value="red"
          items={colorItems}
          renderItem={renderColorItem}
          renderSelectedItem={renderColorSelected}
        />
        <h3 style={headingStyle}>No items</h3>
        <Controlled {...args} items={[]} placeholder="Nothing to pick…" />
        <h3 style={headingStyle}>Custom no-match message</h3>
        <Controlled
          {...args}
          placeholder="Try “xyz”…"
          noMatchMessage={renderNoMatchMessage}
        />
      </div>

      <div className={groupStyle} style={{ maxWidth: "none" }}>
        <h3 style={headingStyle}>Allow new value</h3>
        <div className={rowStyle}>
          <div className={cellStyle}>
            <span style={subheadingStyle}>Enabled</span>
            <ControlledNewValue {...args} placeholder="Type anything…" />
          </div>
          <div className={cellStyle}>
            <span style={subheadingStyle}>Always show option</span>
            <ControlledNewValue
              {...args}
              allowNewValue={{ alwaysShowOption: true }}
              placeholder="Type anything…"
            />
          </div>
          <div className={cellStyle}>
            <span style={subheadingStyle}>Custom render</span>
            <ControlledNewValue
              {...args}
              allowNewValue={{
                renderOption: (input) => <em>Create tag “{input}”</em>,
              }}
              placeholder="Type a new tag…"
            />
          </div>
        </div>
      </div>

      <div className={groupStyle} style={{ maxWidth: "none" }}>
        <h3 style={headingStyle}>Filter algorithms</h3>
        <div className={rowStyle}>
          <div className={cellStyle}>
            <span style={subheadingStyle}>contains (default)</span>
            <Controlled {...args} placeholder="Try “an”…" />
          </div>
          <div className={cellStyle}>
            <span style={subheadingStyle}>startsWith</span>
            <Controlled
              {...args}
              filterAlgorithm="startsWith"
              placeholder="Try “ba”…"
            />
          </div>
          <div className={cellStyle}>
            <span style={subheadingStyle}>none (consumer-filtered)</span>
            <Controlled
              {...args}
              filterAlgorithm="none"
              placeholder="Never filters"
            />
          </div>
          <div className={cellStyle}>
            <span style={subheadingStyle}>custom (matches value)</span>
            <Controlled
              {...args}
              filterAlgorithm={(input, _text, optionValue) =>
                optionValue.includes(input.toLowerCase())
              }
              placeholder="Filters against the value"
            />
          </div>
        </div>
      </div>

      <div className={groupStyle}>
        <h3 style={headingStyle}>Inside a dialog and autofocused</h3>
        <div>
          <DialogExample {...args} />
        </div>
      </div>

      <div className={groupStyle}>
        <h3 style={headingStyle}>Required + clearable</h3>
        <RequiredClearableCombobox />
      </div>

      <div className={groupStyle}>
        <h3 style={headingStyle}>Collapsible options</h3>
        <Controlled
          {...args}
          items={treeItems}
          renderItem={undefined}
          placeholder="Pick a food…"
        />
      </div>
    </div>
  ),
};

// The multiple counterpart for the Alignment story. Kept unexported — every
// export of a stories file becomes a story of its own.
const AlignedMulti = (args: ControlArgs) => {
  const spreadArgs = args as Omit<
    MultiComboboxProps,
    "items" | "value" | "onChange" | "allowNewValue" | "multiple"
  >;
  const [values, setValues] = useState<string[]>(["fig", "apple"]);
  return (
    <Combobox
      multiple
      items={sampleItems}
      renderItem={renderSampleItem}
      {...spreadArgs}
      value={values}
      onChange={setValues}
    />
  );
};

export const Alignment: Story = {
  render: (args: ControlArgs) => (
    <div
      style={{
        display: "grid",
        // The read-only column is wider than its value, so the alignment shows
        gridTemplateColumns: "auto auto 140px auto auto",
        columnGap: 32,
        rowGap: 12,
        alignItems: "center",
        justifyContent: "start",
      }}
    >
      <span />
      <span style={subheadingStyle}>Editable</span>
      <span style={subheadingStyle}>Read-only</span>
      <span style={subheadingStyle}>Kitchen sink</span>
      <span style={subheadingStyle}>Multiple</span>
      {alignments.map((align) => (
        <Fragment key={align}>
          <span style={subheadingStyle}>{align}</span>
          <Controlled {...args} value="banana" align={align} width="sm" />
          <Controlled
            {...args}
            value="banana"
            align={align}
            width="sm"
            readonly
          />
          <Controlled
            {...args}
            value="banana"
            align={align}
            width="sm"
            {...kitchenSinkProps}
          />
          <AlignedMulti {...args} align={align} width="sm" />
        </Fragment>
      ))}
    </div>
  ),
};

// The multiple counterpart of the kitchen sink for the Sizes story. Kept
// unexported — every export of a stories file becomes a story of its own.
const SizedMultiKitchenSink = ({
  size,
  ...args
}: ControlArgs & { size: ComboboxProps["size"] }) => {
  const spreadArgs = args as Omit<
    MultiComboboxProps,
    "items" | "value" | "onChange" | "allowNewValue" | "multiple" | "size"
  >;
  const [values, setValues] = useState<string[]>(["banana", "apple"]);
  return (
    <Combobox
      multiple
      items={sampleItems}
      renderItem={renderSampleItem}
      {...spreadArgs}
      size={size}
      {...kitchenSinkProps}
      clearable
      value={values}
      onChange={setValues}
    />
  );
};

export const Sizes: Story = {
  render: (args: ControlArgs) => (
    <div className={sectionStyle}>
      <div className={groupStyle} style={{ maxWidth: "none" }}>
        {formInputSizes.map((size) => (
          <div key={size}>
            <h3 style={headingStyle}>{size}</h3>
            <div className={rowStyle}>
              <div className={cellStyle}>
                <span style={subheadingStyle}>single</span>
                <ControlledNewValue
                  {...args}
                  value="banana"
                  size={size}
                  {...kitchenSinkProps}
                />
              </div>
              <div className={cellStyle}>
                <span style={subheadingStyle}>multiple</span>
                <SizedMultiKitchenSink {...args} size={size} />
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  ),
};

const CollapsibleMultiDemo = () => {
  const [value, setValue] = useState<string[]>([]);
  return (
    <Combobox
      multiple
      items={treeItems}
      value={value}
      onChange={(next) => setValue(next)}
      placeholder="Pick several foods…"
    />
  );
};

export const Multiple: StoryObj<MultiComboboxProps> = {
  args: {
    disabled: false,
    invalid: false,
    readonly: false,
    loading: false,
    clearInputOnSelect: true,
    variant: "default",
    size: "md",
  },
  render: (args: MultiComboboxProps) => (
    <div className={sectionStyle}>
      <MultipleDemo {...args} />
      <div className={groupStyle}>
        <h3 style={headingStyle}>Collapsible options</h3>
        <CollapsibleMultiDemo />
      </div>
    </div>
  ),
};
