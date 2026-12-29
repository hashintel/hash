import { ComposerPrimitive } from "@assistant-ui/react";

import { referenceDirectiveFormatter } from "@hashintel/brunch-agent";
import { css } from "@hashintel/ds-helpers/css";

import type {
  TriggerAdapter,
  TriggerMatch,
  TriggerMatcher,
} from "@assistant-ui/react";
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
  flexWrap: "wrap",
  alignItems: "baseline",
  justifyContent: "flex-end",
  columnGap: "2",
  rowGap: "0.5",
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
  marginRight: "auto",
  overflowWrap: "anywhere",
});

const itemTypeStyle = css({
  flexShrink: 0,
  color: "neutral.fg.muted",
  fontSize: "xs",
});

/** What holds the item, which tells items of the same name apart. */
const itemScopeStyle = css({
  minWidth: "[0]",
  overflowWrap: "anywhere",
  color: "neutral.fg.muted",
  fontSize: "xs",
});

const emptyStyle = css({
  paddingX: "2",
  paddingY: "1",
  color: "neutral.fg.muted",
});

const referenceTriggerChars: ReadonlySet<string> = new Set(["$", "#"]);

/**
 * The reference trigger the caret is in: `triggerChar` at the start of a
 * line, after a reference or after a space, then a query that may hold single
 * spaces, up to the caret. A space straight after the trigger, two spaces in
 * a row, any other whitespace or a later reference trigger ends it.
 */
export const matchReferenceTrigger = (
  text: string,
  triggerChar: string,
  cursorPosition: number,
): TriggerMatch | null => {
  const before = text.slice(0, cursorPosition);
  const last = referenceDirectiveFormatter.parse(before).at(-1);
  if (last?.kind !== "text") return null;
  const lineStart =
    Math.max(last.text.lastIndexOf("\n"), last.text.lastIndexOf("\r")) + 1;
  const tail = last.text.slice(lineStart);
  const tailStart = before.length - tail.length;

  // Escape closes a popover by moving its caret to just before the trigger,
  // which must not reopen it for an earlier one.
  if (tail.endsWith(" ") && text.startsWith(triggerChar, cursorPosition))
    return null;

  for (let index = tail.length - 1; index >= 0; index--) {
    const character = tail.charAt(index);
    if (character !== " " && /\s/u.test(character)) return null;
    if (index > 0 && tail[index - 1] !== " ") continue;
    if (tail.startsWith(triggerChar, index)) {
      const query = tail.slice(index + triggerChar.length);
      if (query.startsWith(" ") || query.includes("  ")) return null;
      return {
        query,
        offset: tailStart + index,
        endOffset: cursorPosition,
      };
    }
    if (referenceTriggerChars.has(character) && tail[index + 1] !== " ")
      return null;
  }
  return null;
};

/**
 * Matches a trigger only while `adapter` has something to offer for it, so
 * Enter sends a message that ends in anything else. `$` before a digit is an
 * amount of money.
 */
const offeredTriggerMatcher =
  (adapter: TriggerAdapter | undefined): TriggerMatcher =>
  (text, triggerChar, cursorPosition) => {
    if (adapter === undefined) return null;
    const match = matchReferenceTrigger(text, triggerChar, cursorPosition);
    if (match === null) return null;
    if (triggerChar === "$" && /^\d/u.test(match.query)) return null;
    return adapter.search?.(match.query).length === 0 ? null : match;
  };

/**
 * One reference trigger: typing `char` offers the adapter's items, and
 * picking one puts a directive in the draft (Brunch's reference directive
 * formatter), which the rich input draws as a chip. Without an adapter,
 * `char` is plain text, and the formatter still reads the draft.
 */
export const ReferenceTrigger = ({
  char,
  label,
  adapter,
  matcher = offeredTriggerMatcher(adapter),
  emptyStatus = "No matches",
  children,
}: {
  char: string;
  /** The list's accessible name. */
  label: string;
  adapter: TriggerAdapter | undefined;
  /** When the list is open; by default, while the adapter offers something. */
  matcher?: TriggerMatcher;
  /** What the open list says when it has no items. */
  emptyStatus?: ReactNode;
  /** Rendered in the trigger's popover scope, open or closed. */
  children?: ReactNode;
}) => (
  <ComposerPrimitive.TriggerPopover
    aria-label={label}
    char={char}
    adapter={adapter}
    matcher={matcher}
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
