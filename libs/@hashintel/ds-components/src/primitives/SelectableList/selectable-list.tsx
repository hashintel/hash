/* eslint-disable @typescript-eslint/no-use-before-define */

import { Combobox } from "@ark-ui/react/combobox";
import { Menu, useMenu, useMenuContext } from "@ark-ui/react/menu";
import { Portal } from "@ark-ui/react/portal";
import { Select } from "@ark-ui/react/select";
import { addDomEvent, isFocusable, nextTick } from "@zag-js/dom-query";
import { isPointInPolygon } from "@zag-js/rect-utils";
import {
  createContext,
  use,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";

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
  hasEnabledDescendant,
  hasSelectedDescendant,
  headerRowId,
  isCollapsibleItem,
  isCustomItem,
  isGroup,
  loopSelectionKeyDown,
  toPublicItemId,
  useCollapsibleExpansion,
  useCollapsibleToggleKeyDown,
  useCustomRowNavigation,
  useNormalizedItems,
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
  openSubmenu: string | null;
  setOpenSubmenu: React.Dispatch<React.SetStateAction<string | null>>;
  /** Whether this list has collapsible rows, so every row keeps a chevron column */
  hasCollapsibleRows: boolean;
};

const NestedMenuDepthContext = createContext(0);

// Small hand movements shouldn't keep the old panel open indefinitely.
const crossingRestMs = 150;
const crossingStepPx = 10;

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
  const parentDepth = use(NestedMenuDepthContext);
  const depth = parentDepth + 1;
  const triggerRef = useRef<HTMLDivElement>(null);
  /** Set while the pointer crosses the parent towards the panel. */
  const crossing = useRef<
    { timer: number; from: PointerEvent; last: PointerEvent } | undefined
  >(undefined);
  const parentMenu = useMenuContext();
  const itemId = getItemId(item);
  const open = ctx.openSubmenu === itemId;
  const [openedFromSibling, setOpenedFromSibling] = useState(false);

  const openPanel = () => {
    setOpenedFromSibling(ctx.openSubmenu !== null);
    ctx.setOpenSubmenu(itemId);
  };

  const submenu = useMenu({
    open,
    loopFocus: false,
    ids: { trigger: itemId },
    positioning: {
      placement: "right-start",
      offset: { mainAxis: 0 },
      shift: -contentPaddingPx[ctx.size],
      overflowPadding: viewportGapPx,
    },
    onOpenChange: ({ open: nextOpen }) => {
      // Zag keeps tracking exits from its polygon even after its 100ms timer fires.
      if (
        submenu.service.event.current().type === "DELAY.CLOSE" &&
        crossing.current !== undefined
      ) {
        return;
      }
      if (nextOpen) {
        openPanel();
      } else if (open) {
        // A late close from the previous trigger must not dismiss its sibling.
        ctx.setOpenSubmenu((active) => (active === itemId ? null : active));
      }
    },
  });

  const onPanelOpen = useEffectEvent(() => {
    if (openedFromSibling) {
      // The outgoing panel queues a return to the parent on the next frame.
      queueMicrotask(() => submenu.service.send({ type: "FOCUS_MENU" }));
      parentMenu.setHighlightedValue(itemId);
    }
    // On the first controlled keyboard open, Zag skips its usual first-item highlight.
    if (
      submenu.service.event.current().type === "CONTROLLED.OPEN" &&
      submenu.service.event.previous().type === "OPEN_AUTOFOCUS"
    ) {
      submenu.service.send({ type: "HOME" });
    }
  });

  // Zag must record the hovered row before its document listener unlocks the
  // parent. Clearing the polygon first restores the old highlight on close.
  const endCrossing = (last: PointerEvent) => {
    window.clearTimeout(crossing.current?.timer);
    crossing.current = undefined;
    if (!submenu.service.state.matches("closing")) {
      return;
    }
    const move = new PointerEvent("pointermove", {
      bubbles: true,
      pointerType: last.pointerType,
      clientX: last.clientX,
      clientY: last.clientY,
    });
    last.target?.dispatchEvent(move);
    queueMicrotask(() => {
      flushSync(() => submenu.service.context.set("intentPolygon", null));
      triggerRef.current?.ownerDocument.dispatchEvent(move);
    });
  };

  const onPress = useEffectEvent((event: PointerEvent, parent: HTMLElement) => {
    if (
      event.pointerType !== "mouse" ||
      submenu.service.state.matches("open") ||
      !triggerRef.current ||
      !(event.target instanceof Element)
    ) {
      return;
    }
    if (parent.contains(event.target)) {
      endCrossing(event);
    } else if (!event.target.closest('[data-scope="menu"]')) {
      submenu.service.refs.get("parent")?.send({
        type: "CLOSE",
        restoreFocus: !event.composedPath().some(isFocusable),
      });
    }
  });

  // Don't start a sibling's hover timer on the way to this submenu.
  const onParentMove = useEffectEvent((event: PointerEvent) => {
    if (
      event.pointerType !== "mouse" ||
      !submenu.service.state.matches("closing")
    ) {
      return;
    }
    const polygon = submenu.service.context.get("intentPolygon");
    if (
      !polygon ||
      !isPointInPolygon(polygon, { x: event.clientX, y: event.clientY })
    ) {
      return;
    }
    const towardPanel =
      triggerRef.current?.getAttribute("data-side") === "left" ? -1 : 1;
    const current = crossing.current;
    // The first point after a vertical move is also the polygon's apex.
    if (!current && event.movementX * towardPanel <= 0) {
      return;
    }
    event.stopPropagation();
    if (current) {
      const dx = (event.clientX - current.from.clientX) * towardPanel;
      const dy = event.clientY - current.from.clientY;
      if (dx < 0 || Math.hypot(dx, dy) < crossingStepPx) {
        crossing.current = { ...current, last: event };
        return;
      }
    }
    window.clearTimeout(current?.timer);
    crossing.current = {
      from: event,
      last: event,
      timer: window.setTimeout(() => {
        if (crossing.current) {
          endCrossing(crossing.current.last);
        }
      }, crossingRestMs),
    };
  });

  useEffect(() => {
    if (!submenu.api.open) {
      return;
    }
    const parent = triggerRef.current?.closest<HTMLElement>('[role="menu"]');
    if (!parent) {
      return;
    }
    onPanelOpen();
    const removeMove = addDomEvent(
      parent,
      "pointermove",
      (event) => onParentMove(event),
      true,
    );
    const removePress = addDomEvent(
      depth === 1 ? parent.ownerDocument : parent,
      "pointerdown",
      (event) => onPress(event, parent),
      true,
    );
    return () => {
      removeMove();
      // Zag ignores outside presses for two frames after removing a layer.
      if (depth === 1) {
        nextTick(removePress);
      } else {
        removePress();
      }
      window.clearTimeout(crossing.current?.timer);
      crossing.current = undefined;
    };
  }, [depth, submenu.api.open]);

  return (
    <Menu.RootProvider value={submenu}>
      <Menu.TriggerItem
        ref={triggerRef}
        className={className}
        data-selected={isSelected || undefined}
        onPointerMove={(event) => {
          // Only the first panel needs Zag's hover delay. The capture listener
          // above filters moves that are still headed into the active panel.
          if (
            event.pointerType === "mouse" &&
            ctx.openSubmenu !== null &&
            !open
          ) {
            openPanel();
          }
        }}
      >
        {body}
      </Menu.TriggerItem>
      <Portal container={portalContainerRef}>
        <Menu.Positioner
          data-skip-fade={
            (open ? openedFromSibling : ctx.openSubmenu !== null) || undefined
          }
          style={{
            zIndex: `calc(var(--z-index-popover) + ${depth})`,
          }}
          onKeyDownCapture={(event) => {
            // A pointer-opened menu has focus but no highlighted item yet.
            if (
              event.key === "ArrowRight" &&
              submenu.api.highlightedValue === null &&
              event.target instanceof HTMLElement &&
              event.target.id === submenu.api.getContentProps().id
            ) {
              event.preventDefault();
              submenu.service.send({ type: "HOME" });
              return;
            }
            loopSelectionKeyDown(event, submenu.api);
          }}
        >
          <NestedMenuDepthContext value={depth}>
            <SelectableList
              items={subItems}
              size={ctx.size}
              selected={ctx.selectedSet}
              className={item.subMenu?.className}
              header={item.subMenu?.header}
              footer={item.subMenu?.footer}
            />
          </NestedMenuDepthContext>
        </Menu.Positioner>
      </Portal>
    </Menu.RootProvider>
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
  // Selection matches the consumer-facing id, so when a duplicated id is
  // selected every occurrence shows it; highlight and expansion stay per-row.
  const isSelected = ctx.selectedSet.has(toPublicItemId(itemId));
  const isInteractive = !item.disabled && !item.loading;
  const collapsible = isCollapsibleItem(item);
  const expanded = collapsible && ctx.expansion.expandedIds.has(itemId);
  // A collapsed row badges its chevron while a selected item hides inside.
  const containsSelection =
    collapsible && !expanded && hasSelectedDescendant(item, ctx.selectedSet);
  const collapseDimmed = collapsible && !hasEnabledDescendant(item);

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
      collapseDimmed={collapseDimmed}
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
              item.onClick(toPublicItemId(itemId));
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
      item.onClick(toPublicItemId(itemId));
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
  const normalizedItems = useNormalizedItems(items);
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

  const [openSubmenu, setOpenSubmenu] = useState<string | null>(null);
  const ctx: RenderCtx = {
    as,
    size,
    selectedSet,
    expansion,
    openSubmenu,
    setOpenSubmenu,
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
