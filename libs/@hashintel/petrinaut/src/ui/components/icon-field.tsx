import {
  Combobox,
  Form,
  Icon,
  type IconName,
  iconNames,
  Tooltip,
} from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

const itemStyle = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  minWidth: "[0]",
});

const itemIconStyle = css({
  display: "inline-flex",
  width: "4",
  justifyContent: "center",
  flexShrink: 0,
  color: "neutral.s100",
});

/** "arrowRight" → "Arrow right", so the list reads as words and filters on them. */
const iconLabel = (name: string): string => {
  const words = name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

const ICON_ITEMS = iconNames
  .map((name) => ({ value: name as string, text: iconLabel(name) }))
  .sort((left, right) => left.text.localeCompare(right.text));

export const isIconName = (value: string | undefined): value is IconName =>
  value !== undefined && (iconNames as readonly string[]).includes(value);

const readOnlyValueStyle = css({
  display: "inline-flex",
  minHeight: "[28px]",
  alignItems: "center",
  fontSize: "sm",
  color: "neutral.s85",
});

const IconOption: React.FC<{ value: string }> = ({ value }) => (
  <span className={itemStyle}>
    <span className={itemIconStyle}>
      {isIconName(value) ? <Icon name={value} size="sm" /> : null}
    </span>
    {ICON_ITEMS.find((item) => item.value === value)?.text ?? value}
  </span>
);

/**
 * Picks an icon from the design system's icon set for a place or a
 * transition. Typing filters the list; clearing the field goes back to the
 * default shape.
 */
export const IconField: React.FC<{
  /** The owner, named in the field's accessible label ("Place icon"). */
  owner: "Place" | "Transition";
  value: string | undefined;
  onChange: (icon: string | null) => void;
  disabled?: boolean;
  tooltip?: string;
}> = ({ owner, value, onChange, disabled = false, tooltip }) => (
  <Form.Field label="Icon" size="sm" disabled={disabled}>
    {disabled ? (
      <Tooltip content={tooltip} disableTooltip={!tooltip}>
        <span className={readOnlyValueStyle}>
          {value ? <IconOption value={value} /> : "None"}
        </span>
      </Tooltip>
    ) : (
      <Combobox
        aria-label={`${owner} icon`}
        items={ICON_ITEMS}
        value={value ?? null}
        onChange={onChange}
        clearable
        placeholder="None"
        renderItem={(name) => <IconOption value={name} />}
        renderSelectedItem={(name) => <IconOption value={name} />}
        prefix={{
          iconName: isIconName(value) ? value : "shapes",
          variant: "subtle",
        }}
      />
    )}
  </Form.Field>
);
