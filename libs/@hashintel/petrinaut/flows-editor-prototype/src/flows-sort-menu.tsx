/**
 * The sort menu of the Flows list, Triggers and All runs (sort-order-menus = SALT-SORTMENU, 30 Nov): the DS
 * `SortMenu`, one list of keys with a direction arrow on the selected row's right. The DS marks the selected row in
 * brand blue; Flows menus mark it with the neutral grey (GREY-ROW), so a style element gives the sort menu's rows the
 * values the DS neutral `selectedTone` uses (`selectable-list-item.recipe.ts`).
 */
import { type IconName, SortMenu } from "@hashintel/ds-components";

type FlowsSortMenuProps<SortKey extends string> = React.ComponentProps<typeof SortMenu<SortKey>>;

type SortIcon = "alphabetical" | "numeric" | "generic";
type Direction = "ASCENDING" | "DESCENDING";

/** The DS sort menu's own direction glyphs (`sort-menu-util.ts`), for a trigger that draws its own icon. */
const directionIcons: Record<SortIcon, Record<Direction, IconName>> = {
  alphabetical: { ASCENDING: "sortDownAlphabetical", DESCENDING: "sortUpAlphabetical" },
  numeric: { ASCENDING: "sortDownNumeric", DESCENDING: "sortUpNumeric" },
  generic: { ASCENDING: "sortUp", DESCENDING: "sortDown" },
};

export const sortDirectionIcon = (sortIcon: SortIcon | undefined, direction: Direction): IconName =>
  directionIcons[sortIcon ?? "alphabetical"][direction];

const scope = `[data-scope=menu][data-part=content]:has(button[aria-label^="Sort by "])`;

const neutralRowsStyle = `${scope} [data-selected],${scope} [data-highlighted]{background-color:var(--colors-neutral-a25) !important;--item-bg:var(--colors-neutral-s25)}${scope} [data-selected]{color:var(--colors-neutral-fg-max);font-weight:inherit}`;

export const FlowsSortMenu = <SortKey extends string = string>(props: FlowsSortMenuProps<SortKey>) => (
  <>
    <style>{neutralRowsStyle}</style>
    <SortMenu<SortKey> {...props} />
  </>
);
