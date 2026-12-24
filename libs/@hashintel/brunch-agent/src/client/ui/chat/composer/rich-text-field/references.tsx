import { ComposerPrimitive } from "@assistant-ui/react";

import { referenceDirectiveFormatter } from "@hashintel/brunch-agent";
import { css } from "@hashintel/ds-helpers/css";

import type { TriggerAdapter } from "@assistant-ui/react";
import type { DirectiveChipProps } from "@assistant-ui/react-lexical";
import type { ReactNode } from "react";

const popoverStyle = css({
  position: "absolute",
  bottom: "[calc(100% + {spacing.2})]",
  left: "0",
  zIndex: "[10]",
  display: "flex",
  flexDirection: "column",
  minWidth: "[220px]",
  maxWidth: "[100%]",
  maxHeight: "[240px]",
  overflowY: "auto",
  padding: "1",
  borderRadius: "md",
  backgroundColor: "neutral.s00",
  border: "[1px solid {colors.neutral.bd.subtle}]",
  boxShadow: "md",
  color: "neutral.fg.body",
  fontSize: "sm",
});

const itemStyle = css({
  display: "flex",
  alignItems: "baseline",
  justifyContent: "space-between",
  gap: "2",
  minWidth: "[0]",
  paddingX: "2",
  paddingY: "1",
  borderRadius: "sm",
  textAlign: "left",
  cursor: "pointer",
  "&[data-highlighted]": {
    backgroundColor: "blue.bg.subtle",
    color: "blue.fg.heading",
  },
  _hover: {
    backgroundColor: "neutral.bg.surface.hover",
  },
});

const itemLabelStyle = css({
  minWidth: "[0]",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});

const itemTypeStyle = css({
  flexShrink: 0,
  color: "neutral.fg.muted",
  fontSize: "xs",
});

/** What holds the item, which tells items of the same name apart. */
const itemScopeStyle = css({
  flexShrink: 1,
  minWidth: "[0]",
  marginLeft: "auto",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
  color: "neutral.fg.muted",
  fontSize: "xs",
});

const emptyStyle = css({
  paddingX: "2",
  paddingY: "1",
  color: "neutral.fg.muted",
});

/**
 * One reference trigger: typing `char` offers the adapter's items, and
 * picking one puts a directive in the draft (Brunch's reference directive
 * formatter), which the rich input draws as a chip.
 */
export const ReferenceTrigger = ({
  char,
  label,
  adapter,
  emptyStatus = "No matches",
  children,
}: {
  char: string;
  /** The list's accessible name. */
  label: string;
  adapter: TriggerAdapter;
  /** What the open list says when it has no items. */
  emptyStatus?: ReactNode;
  /** Rendered in the trigger's popover scope, open or closed. */
  children?: ReactNode;
}) => (
  <ComposerPrimitive.TriggerPopover
    aria-label={label}
    char={char}
    adapter={adapter}
    className={popoverStyle}
  >
    <ComposerPrimitive.TriggerPopover.Directive
      formatter={referenceDirectiveFormatter}
    />
    {children}
    <ComposerPrimitive.TriggerPopoverItems>
      {(items) =>
        items.length === 0 ? (
          <span className={emptyStyle}>{emptyStatus}</span>
        ) : (
          items.map((item, index) => (
            <ComposerPrimitive.TriggerPopoverItem
              key={`${item.type}:${item.id}`}
              item={item}
              index={index}
              className={itemStyle}
            >
              <span className={itemLabelStyle}>{item.label}</span>
              {item.description !== undefined && (
                <span className={itemScopeStyle}>{item.description}</span>
              )}
              <span className={itemTypeStyle}>{item.type}</span>
            </ComposerPrimitive.TriggerPopoverItem>
          ))
        )
      }
    </ComposerPrimitive.TriggerPopoverItems>
  </ComposerPrimitive.TriggerPopover>
);

const chipStyle = css({
  display: "inline-flex",
  alignItems: "center",
  maxWidth: "[100%]",
  paddingX: "1",
  borderRadius: "sm",
  backgroundColor: "blue.bg.subtle",
  color: "blue.fg.heading",
  whiteSpace: "nowrap",
  overflow: "hidden",
  textOverflow: "ellipsis",
  verticalAlign: "baseline",
});

/**
 * A chosen reference in the field: its readable name. Its identity stays in
 * the draft's directive text, never in what the person reads.
 */
export const ReferenceChip = ({
  directiveId,
  directiveType,
  label,
}: DirectiveChipProps) => (
  <span
    className={chipStyle}
    data-reference-chip
    data-directive-id={directiveId}
    data-directive-type={directiveType}
  >
    {label}
  </span>
);
