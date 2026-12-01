/**
 * One condition's Filter chip, with the two ways a row ends (decided: record condition-row-must-show, condition-row-menu).
 * If and Switch rows end in the chip's own × that deletes the condition (`onRemove`); Find entities rows have no ×
 * and a ⋮ menu after the chip (`rowMenu`).
 */
import { Button, Filter, Menu, type MenuItem } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

/**
 * The row menu: the DS group's action button, a ghost `sm` icon button with no border (FilterGroup.AddFilter, filter-group.tsx),
 * centred on the 32 px row. It sits 8 px from the chip, as the DS group spaces its members (filter-group.recipe.ts, gap 2).
 */
const menuSegmentStyle = css({
  "&[class]": {
    alignSelf: "center",
    flexShrink: 0,
  },
});

export const ConditionFilter = <Operators extends Record<string, unknown>>({
  onRemove,
  rowMenu,
  ...filter
}: Omit<React.ComponentProps<typeof Filter<Operators>>, "removeable"> & {
  /** The chip's last segment is a × that deletes the condition (no ⋮). */
  onRemove?: () => void;
  /** No ×: a ⋮ menu after the chip. */
  rowMenu?: MenuItem[];
}) => (
  <>
    <Filter<Operators> {...filter} removeable={onRemove ? { onRemove } : false} />
    {rowMenu ? (
      <Menu
        position="bottom-end"
        items={rowMenu}
        trigger={
          <Button
            size="sm"
            variant="ghost"
            className={menuSegmentStyle}
            iconName="ellipsisVertical"
            aria-label="Condition options"
          />
        }
      />
    ) : null}
  </>
);
