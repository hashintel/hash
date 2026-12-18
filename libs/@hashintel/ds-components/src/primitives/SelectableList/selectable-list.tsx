/* eslint-disable @typescript-eslint/no-use-before-define */

import { Combobox } from "@ark-ui/react/combobox";
import { Menu, useMenuContext } from "@ark-ui/react/menu";
import { Portal } from "@ark-ui/react/portal";
import { Select } from "@ark-ui/react/select";
import {
  createContext,
  use,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { cx } from "@hashintel/ds-helpers/css";

import { hasCaretModifier, hasCommandModifier } from "../../util/keyboard";
import { usePortalContainerRef } from "../../util/portal-container-context";
import { isEmptyString } from "../../util/string";
import { ItemBody } from "./selectable-list-item";
import { styles as itemStyles } from "./selectable-list-item.recipe";
import {
  type CollapsibleExpansion,
  type CustomItem,
  type Item,
  type ItemOrGroup,
  collectCollapsibleIds,
  footerRowId,
  getItemId,
  hasSelectedDescendant,
  headerRowId,
  isCollapsibleItem,
  isCustomItem,
  isGroup,
  loopSelectionKeyDown,
  useCollapsibleExpansion,
  useCollapsibleToggleKeyDown,
  useCustomRowNavigation,
  useItemsWithCustomIds,
} from "./selectable-list-util";
import {
  contentPaddingPx,
  styles,
  viewportGapPx,
} from "./selectable-list.recipe";
import { useAnchorSizeVars } from "./use-anchor-size-vars";

import type { FormInputSize } from "../../util/form-shared";

export type { CollapsibleExpansion, CustomItem, Item, ItemOrGroup };

export type SelectableListAs = "Menu" | "Select" | "Combobox";

type RenderCtx = {
  as: SelectableListAs;
  size: FormInputSize;
  selectedSet: Set<string>;
  expansion: CollapsibleExpansion;
  pendingSubmenu: string | null;
  setPendingSubmenu: (id: string | null) => void;
  /** Whether this list has collapsible rows, so every row keeps a chevron column */
  hasCollapsibleRows: boolean;
};

const NestedMenuDepthContext = createContext(0);

const NestedMenu = ({
  item,
  subItems,
  body,
  className,
  isSelected,
  ctx,
}: {
  item: Item;
  subItems: Array<ItemOrGroup<Item>>;
  body: React.ReactNode;
  className: string | undefined;
  isSelected: boolean;
  ctx: RenderCtx;
}) => {
  const portalContainerRef = usePortalContainerRef();
  const parentMenu = useMenuContext();
  const parentDepth = use(NestedMenuDepthContext);
  const depth = parentDepth + 1;
  const triggerRef = useRef<HTMLDivElement>(null);
  const positioner = useRef<HTMLDivElement>(null);
  const bridge = useRef<HTMLSpanElement>(null);
  const [skipFadeIn, setSkipFadeIn] = useState(false);
  const [skipFadeOut, setSkipFadeOut] = useState(false);
  const itemId = getItemId(item);

  // Both the trigger and its portaled panel can lead directly to a sibling.
  const handlePointerLeave = (event: React.PointerEvent, open: boolean) => {
    const trigger = triggerRef.current;
    if (!trigger || (!open && ctx.pendingSubmenu !== itemId)) {
      return;
    }
    const next =
      event.relatedTarget instanceof Element
        ? event.relatedTarget.closest('[data-part="trigger-item"]')
        : null;
    const sibling =
      next !== trigger &&
      next?.closest('[role="menu"]') === trigger.closest('[role="menu"]');
    ctx.setPendingSubmenu(sibling ? next.id : null);
    if (open) {
      setSkipFadeOut(sibling);
    }
  };

  // Ark closes 100ms after leaving the trigger, even inside its intent polygon.
  // Extend the trigger only between the mouse and the submenu's near edge, so
  // moving vertically to another trigger still goes straight to Ark.
  const followPointer = (event: React.PointerEvent<HTMLElement>) => {
    if (
      !bridge.current ||
      !positioner.current ||
      event.pointerType !== "mouse"
    ) {
      return;
    }
    const trigger = event.currentTarget.getBoundingClientRect();
    // Keep the last point on the row as the apex while crossing the bridge.
    if (event.clientY < trigger.top || event.clientY >= trigger.bottom) {
      return;
    }
    const panel = positioner.current.getBoundingClientRect();
    const { left, top } = bridge.current.getBoundingClientRect();
    const opensLeft = event.currentTarget.getAttribute("data-side") === "left";
    const edge = (opensLeft ? panel.right : panel.left) - left;
    bridge.current.style.clipPath = `polygon(
      ${event.clientX - left}px ${event.clientY - top}px,
      ${edge}px ${panel.top - top}px,
      ${edge}px ${panel.bottom - top}px
    )`;
  };

  return (
    <Menu.Root
      loopFocus={false}
      ids={{ trigger: itemId }}
      onOpenChange={({ open }) => {
        if (open) {
          setSkipFadeIn(ctx.pendingSubmenu === itemId);
          setSkipFadeOut(false);
          ctx.setPendingSubmenu(null);
        }
      }}
      positioning={{
        placement: "right-start",
        offset: { mainAxis: 0 },
        overlap: true,
        shift: -contentPaddingPx[ctx.size],
        overflowPadding: viewportGapPx,
      }}
    >
      <Menu.Context>
        {(menu) => (
          <>
            <Menu.TriggerItem
              ref={triggerRef}
              className={className}
              data-selected={isSelected || undefined}
              onPointerMove={followPointer}
              onClickCapture={(event) => {
                const overlay = bridge.current;
                if (!overlay || event.target !== overlay) {
                  return;
                }
                // The bridge holds the submenu open for hover only. Hit-test the actual row on click.
                overlay.style.clipPath = "inset(100%)";
                const row = overlay.ownerDocument
                  .elementFromPoint(event.clientX, event.clientY)
                  ?.closest<HTMLElement>('[role^="menuitem"]');
                const value = row?.getAttribute("data-value");
                if (row === event.currentTarget) {
                  return;
                }
                event.stopPropagation();
                if (
                  !row ||
                  row.closest('[role="menu"]') !==
                    event.currentTarget.closest('[role="menu"]') ||
                  row.hasAttribute("data-disabled") ||
                  value == null
                ) {
                  return;
                }
                menu.setOpen(false);
                parentMenu.setHighlightedValue(value);
                row.click();
              }}
              onPointerLeave={(event) => {
                if (bridge.current) {
                  bridge.current.style.clipPath = "inset(100%)";
                }
                handlePointerLeave(event, menu.open);
              }}
            >
              {body}
              {menu.open && (
                <span
                  ref={bridge}
                  aria-hidden
                  style={{
                    position: "absolute",
                    inset: 0,
                    zIndex: 1,
                    clipPath: "inset(100%)",
                  }}
                />
              )}
            </Menu.TriggerItem>
            <Portal container={portalContainerRef}>
              <Menu.Positioner
                ref={positioner}
                onPointerLeave={(event) => handlePointerLeave(event, menu.open)}
                data-skip-fade-in={skipFadeIn || undefined}
                data-skip-fade-out={skipFadeOut || undefined}
                style={{
                  zIndex: `calc(var(--z-index-popover) + ${depth})`,
                }}
                onKeyDownCapture={(event) => loopSelectionKeyDown(event, menu)}
              >
                <NestedMenuDepthContext value={depth}>
                  <SelectableList
                    items={subItems}
                    size={ctx.size}
                    selected={ctx.selectedSet}
                    className={item.subMenuClassName}
                    footer={item.subMenuFooter}
                  />
                </NestedMenuDepthContext>
              </Menu.Positioner>
            </Portal>
          </>
        )}
      </Menu.Context>
    </Menu.Root>
  );
};

/**
 * Keydown handler for presentational rows (custom rows and the header/
 * footer): stops keys from reaching the menu machine, which would otherwise
 * hijack Enter, Space, Home/End and typeahead from the focused child. In a
 * Select, arrows and Enter fall through to zag's content handler so the list
 * highlight/selection can be driven from inside the row (zag already ignores
 * typing from editable elements, but Space and Home/End would act on both the
 * caret and the list, so they stay stopped along with everything else).
 */
const handleRowKeyDown = (as: SelectableListAs, event: React.KeyboardEvent) => {
  const passThrough =
    event.key === "Tab" ||
    event.key === "Escape" ||
    (as === "Select" &&
      (((event.key === "ArrowDown" || event.key === "ArrowUp") &&
        !hasCaretModifier(event)) ||
        (event.key === "Enter" && !hasCommandModifier(event))));
  if (!passThrough) {
    event.stopPropagation();
  }
};

/**
 * A custom row is deliberately not selectable item so the
 * menu machine never highlights it and arrow keys skip it.
 */
const CustomRow = ({ item, ctx }: { item: CustomItem; ctx: RenderCtx }) => {
  const classes = styles({ size: ctx.size });

  return (
    <div
      role="presentation"
      className={classes.customItem}
      data-selectable-list-custom={getItemId(item)}
      onKeyDown={(event) => handleRowKeyDown(ctx.as, event)}
    >
      {item.custom}
    </div>
  );
};

/** Returns the entry with its (non-custom) items indented by `steps` more. */
const indentEntry = (
  entry: ItemOrGroup<Item>,
  steps: number,
): ItemOrGroup<Item> => {
  const indentItem = (child: Item): Item =>
    isCustomItem(child)
      ? child
      : { ...child, indent: (child.indent ?? 0) + steps };
  return isGroup(entry)
    ? { ...entry, items: entry.items.map(indentItem) }
    : indentItem(entry);
};

const ItemRow = ({ item, ctx }: { item: Item; ctx: RenderCtx }) => {
  if (isCustomItem(item)) {
    return <CustomRow item={item} ctx={ctx} />;
  }

  const itemId = getItemId(item);
  const isSelected = ctx.selectedSet.has(itemId);
  const isInteractive = !item.disabled && !item.loading;
  const collapsible = isCollapsibleItem(item);
  const expanded = collapsible && ctx.expansion.expandedIds.has(itemId);
  // A collapsed row badges its chevron while a selected item hides inside.
  const containsSelection =
    collapsible && !expanded && hasSelectedDescendant(item, ctx.selectedSet);

  const classes = itemStyles({
    // A Combobox list is styled like a Select list.
    as: ctx.as === "Menu" ? "Menu" : "Select",
    size: ctx.size,
    tone: item.tone,
    selectedTone: item.selectedTone ?? item.tone,
    selectedStyle: item.selectedStyle ?? "highlight",
    selected: isSelected,
    expanded,
    containsSelection,
  });

  const body = (
    <ItemBody
      item={item}
      size={ctx.size}
      isSelected={isSelected}
      classes={classes}
      expanded={expanded}
      containsSelection={containsSelection}
      onToggleExpansion={
        collapsible ? () => ctx.expansion.onToggle(itemId) : undefined
      }
      reserveChevron={ctx.hasCollapsibleRows}
    />
  );

  // An expanded collapsible item's subItems render as rows of this same
  // list, each indented one step past the parent.
  const revealedSubItems =
    collapsible && expanded
      ? item.subItems.map((entry) =>
          renderEntry(indentEntry(entry, (item.indent ?? 0) + 1), ctx),
        )
      : null;

  if (ctx.as === "Select") {
    return (
      <>
        <Select.Item
          item={item}
          className={classes.item}
          aria-expanded={collapsible ? expanded : undefined}
          data-selected={isSelected || undefined}
          data-loading={(item.loading && !item.disabled) || undefined}
        >
          {body}
        </Select.Item>
        {revealedSubItems}
      </>
    );
  }

  if (ctx.as === "Combobox") {
    return (
      <>
        <Combobox.Item
          item={item}
          className={classes.item}
          aria-expanded={collapsible ? expanded : undefined}
          data-selected={isSelected || undefined}
          data-loading={(item.loading && !item.disabled) || undefined}
        >
          {body}
        </Combobox.Item>
        {revealedSubItems}
      </>
    );
  }

  if (collapsible) {
    const activates = item.onClick !== undefined;
    return (
      <>
        <Menu.Item
          value={itemId}
          disabled={!isInteractive}
          closeOnSelect={
            activates
              ? item.keepOpenOnSelect !== undefined
                ? !item.keepOpenOnSelect
                : undefined
              : false
          }
          onSelect={() => {
            if (item.onClick) {
              item.onClick(itemId);
            } else {
              ctx.expansion.onToggle(itemId);
            }
          }}
          className={classes.item}
          aria-expanded={expanded}
          data-selected={isSelected || undefined}
          data-loading={(item.loading && !item.disabled) || undefined}
        >
          {body}
        </Menu.Item>
        {revealedSubItems}
      </>
    );
  }

  if (item.subItems && item.subItems.length > 0 && isInteractive) {
    return (
      <NestedMenu
        item={item}
        subItems={item.subItems}
        body={body}
        className={classes.item}
        isSelected={isSelected}
        ctx={ctx}
      />
    );
  }

  const closeOnSelect =
    item.keepOpenOnSelect !== undefined ? !item.keepOpenOnSelect : undefined;

  if ("href" in item && item.href && isInteractive) {
    return (
      <Menu.Item value={itemId} closeOnSelect={closeOnSelect} asChild>
        <a
          href={item.href}
          target={item.target}
          className={classes.item}
          data-selected={isSelected || undefined}
        >
          {body}
        </a>
      </Menu.Item>
    );
  }

  const handleSelect = () => {
    if ("onClick" in item && item.onClick) {
      item.onClick(itemId);
    }
  };

  if (item.selectedStyle === "checkbox" && "onClick" in item) {
    return (
      <Menu.CheckboxItem
        value={itemId}
        checked={isSelected}
        disabled={!isInteractive}
        closeOnSelect={closeOnSelect}
        onCheckedChange={handleSelect}
        className={classes.item}
        data-selected={isSelected || undefined}
        data-loading={(item.loading && !item.disabled) || undefined}
      >
        {body}
      </Menu.CheckboxItem>
    );
  }

  return (
    <Menu.Item
      value={itemId}
      disabled={!isInteractive}
      closeOnSelect={closeOnSelect}
      onSelect={handleSelect}
      className={classes.item}
      data-selected={isSelected || undefined}
      data-loading={(item.loading && !item.disabled) || undefined}
    >
      {body}
    </Menu.Item>
  );
};

const renderEntry = (
  entry: ItemOrGroup<Item>,
  ctx: RenderCtx,
): React.ReactNode => {
  if (isGroup(entry)) {
    const groupClasses = styles({ size: ctx.size });
    const showLabel =
      typeof entry.label === "string"
        ? !isEmptyString(entry.label)
        : entry.label !== undefined && entry.label !== null;

    if (ctx.as === "Select") {
      return (
        <Select.ItemGroup key={entry.id} className={groupClasses.group}>
          {showLabel && (
            <Select.ItemGroupLabel className={groupClasses.groupLabel}>
              {entry.label}
            </Select.ItemGroupLabel>
          )}
          {entry.items.map((child) => (
            <ItemRow key={getItemId(child)} item={child} ctx={ctx} />
          ))}
        </Select.ItemGroup>
      );
    }

    if (ctx.as === "Combobox") {
      return (
        <Combobox.ItemGroup key={entry.id} className={groupClasses.group}>
          {showLabel && (
            <Combobox.ItemGroupLabel className={groupClasses.groupLabel}>
              {entry.label}
            </Combobox.ItemGroupLabel>
          )}
          {entry.items.map((child) => (
            <ItemRow key={getItemId(child)} item={child} ctx={ctx} />
          ))}
        </Combobox.ItemGroup>
      );
    }

    return (
      <Menu.ItemGroup key={entry.id} className={groupClasses.group}>
        {showLabel && (
          <Menu.ItemGroupLabel className={groupClasses.groupLabel}>
            {entry.label}
          </Menu.ItemGroupLabel>
        )}
        {entry.items.map((child) => (
          <ItemRow key={getItemId(child)} item={child} ctx={ctx} />
        ))}
      </Menu.ItemGroup>
    );
  }

  return <ItemRow key={getItemId(entry)} item={entry} ctx={ctx} />;
};

/**
 * Renders the visual body of a selectable list — a styled content
 * container with items, groups, empty state, and loading state.
 *
 * Pass `as="Menu"` (default) to render inside an ark-ui `Menu.Root`,
 * `as="Select"` to render inside an ark-ui `Select.Root`, or
 * `as="Combobox"` to render inside an ark-ui `Combobox.Root`. The consumer
 * is responsible for setting the parent's `open` state, `closeOnSelect`,
 * `composite`, and any value/highlight callbacks. For an always-open
 * embedded menu pass `open` and `closeOnSelect={false}` to the parent
 * `Menu.Root`. For a popover-style menu use a `Menu.Trigger` /
 * `Select.Trigger` + `Positioner` (see the `Menu` / `Select` components).
 */
export const SelectableList = ({
  as = "Menu",
  className,
  items = [],
  selected,
  size = "md",
  emptyState,
  header,
  footer,
  swapHeaderFooterOnFlip = false,
  highlightNavigated = false,
  expansion: expansionProp,
}: {
  /** Which ark-ui primitive set to render inside. Defaults to Menu. */
  as?: SelectableListAs;
  className?: string;
  items?: Array<ItemOrGroup<Item>>;
  size?: FormInputSize;
  selected?: string[] | Set<string>;
  emptyState?: React.ReactNode;
  /**
   * Pinned above the items, outside the scrollable area. Undecorated —
   * supply your own divider if needed.
   */
  header?: React.ReactNode;
  /**
   * Pinned below the items, outside the scrollable area. Undecorated —
   * supply your own divider if needed.
   */
  footer?: React.ReactNode;
  /**
   * Swap the header and footer when the dropdown flips to open upward
   * (placement `top*`), keeping the header on the edge nearest the trigger.
   */
  swapHeaderFooterOnFlip?: boolean;
  highlightNavigated?: boolean;
  /**
   * Expansion state for `collapsible` items. Omit to let the list manage
   * expansion internally; pass it when the consumer needs the set of visible
   * rows itself (e.g. to build an ark collection) — see
   * `useCollapsibleExpansion`.
   */
  expansion?: CollapsibleExpansion;
}) => {
  const selectedSet = useMemo(() => new Set(selected ?? []), [selected]);
  const normalizedItems = useItemsWithCustomIds(items);
  const internalExpansion = useCollapsibleExpansion(
    normalizedItems,
    selectedSet,
  );
  const expansion = expansionProp ?? internalExpansion;
  const hasCollapsibleRows = useMemo(
    () => collectCollapsibleIds(normalizedItems).size > 0,
    [normalizedItems],
  );
  const hasHeader = header !== undefined && header !== null;
  const hasFooter = footer !== undefined && footer !== null;
  const handleCustomRowKeyDown = useCustomRowNavigation(normalizedItems, {
    hasHeader,
    hasFooter,
    expandedIds: expansion.expandedIds,
  });
  const handleCollapsibleKeyDown = useCollapsibleToggleKeyDown(
    normalizedItems,
    expansion,
  );
  const classes = styles({
    size,
    component: as === "Menu" ? "menu" : "select",
  });

  const isEmpty = normalizedItems.length === 0;
  const contentRef = useAnchorSizeVars();

  // The scroll area may not shrink below min(200px, the list's natural
  // height) — see the recipe. CSS cannot compare a length with an intrinsic
  // size, so measure the natural height into a variable via a sizer element.
  const scrollSizerRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const sizer = scrollSizerRef.current;
    const scrollArea = sizer?.parentElement;
    if (!sizer || !scrollArea) {
      return undefined;
    }
    const observer = new ResizeObserver(() => {
      scrollArea.style.setProperty(
        "--selectable-list-items-height",
        `${sizer.offsetHeight}px`,
      );
    });
    observer.observe(sizer);
    return () => observer.disconnect();
  }, [hasHeader, hasFooter]);

  // Ark closes the old panel before the next trigger's hover delay ends.
  // Carry the switch across intermediate triggers within this list only.
  const [pendingSubmenu, setPendingSubmenu] = useState<string | null>(null);
  const ctx: RenderCtx = {
    as,
    size,
    selectedSet,
    expansion,
    pendingSubmenu,
    setPendingSubmenu,
    hasCollapsibleRows,
  };

  const listBody = isEmpty ? (
    <div className={classes.emptyContainer}>{emptyState}</div>
  ) : (
    normalizedItems.map((item) => renderEntry(item, ctx))
  );

  const swapOnFlip = swapHeaderFooterOnFlip ? "" : undefined;

  // With a header/footer, scrolling moves to an inner wrapper so they stay
  // pinned while the items scroll. Both edges take part in keyboard
  // navigation as custom rows (skipped by arrows, Tab stops when focusable).
  const body =
    hasHeader || hasFooter ? (
      <>
        {hasHeader && (
          <div
            role="presentation"
            className={classes.header}
            data-selectable-list-custom={headerRowId}
            data-selectable-list-swap-on-flip={swapOnFlip}
            onKeyDown={(event) => handleRowKeyDown(as, event)}
          >
            {header}
          </div>
        )}
        <div className={classes.scrollArea} data-selectable-list-scroll="">
          <div ref={scrollSizerRef} className={classes.scrollSizer}>
            {listBody}
          </div>
        </div>
        {hasFooter && (
          <div
            role="presentation"
            className={classes.footer}
            data-selectable-list-custom={footerRowId}
            data-selectable-list-swap-on-flip={swapOnFlip}
            onKeyDown={(event) => handleRowKeyDown(as, event)}
          >
            {footer}
          </div>
        )}
      </>
    ) : (
      listBody
    );

  const navigatedAttr = highlightNavigated ? "" : undefined;

  if (as === "Select") {
    return (
      <Select.Content
        ref={contentRef}
        className={cx(classes.content, className)}
        data-highlight-navigated={navigatedAttr}
      >
        {body}
      </Select.Content>
    );
  }

  if (as === "Combobox") {
    return (
      <Combobox.Content
        ref={contentRef}
        className={cx(classes.content, className)}
        data-highlight-navigated={navigatedAttr}
      >
        {body}
      </Combobox.Content>
    );
  }

  return (
    <Menu.Context>
      {(menu) => (
        <Menu.Content
          ref={contentRef}
          className={cx(classes.content, className)}
          data-highlight-navigated={navigatedAttr}
          onKeyDownCapture={(event) => {
            handleCollapsibleKeyDown(event, menu);
            handleCustomRowKeyDown(event, menu);
          }}
        >
          {body}
        </Menu.Content>
      )}
    </Menu.Context>
  );
};
