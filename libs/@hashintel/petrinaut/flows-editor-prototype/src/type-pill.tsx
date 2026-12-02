/**
 * A value's type as a grey pill right after its name (output-row-align D9 badge: 18 px high, 4 px corners, 12 / 16,
 * the faint fill, muted words). One part for every place a type sits beside a name: output rows, the later-steps and
 * Use in a step menus, and the source and "@" menus (menu-at AT-PILL-24-NEUTRAL, ledger L585: after the name, not at
 * the row's right edge).
 */
import { Tooltip } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";

export const typePillStyle = css({
  display: "inline-flex",
  alignItems: "center",
  flexShrink: 0,
  height: "[18px]",
  paddingX: "1",
  borderRadius: "sm",
  backgroundColor: "neutral.a10",
  textStyle: "xs",
  lineHeight: "[16px]",
  color: "neutral.fg.muted",
  whiteSpace: "nowrap",
});

/** A property's types in words: the first `shown` types, then "+N" for the rest (Aakarsh, 30 Oct: fit what you can, then +N). The pill shows one. */
export const typePillWords = (types: readonly string[], shown = 1) => {
  const rest = types.length - shown;
  return `${types.slice(0, shown).join(", ")}${rest > 0 ? ` +${rest}` : ""}`;
};

/**
 * The pill. Given `types` it writes them with typePillWords and, when some are left behind the "+N", the design system
 * Tooltip lists them all, comma separated (ledger L280: as many types as fit, then +N; hover lists all). Nothing hidden,
 * no tooltip.
 */
export const TypePill = ({
  children,
  className,
  types,
  shown = 1,
}: {
  children?: React.ReactNode;
  className?: string;
  types?: readonly string[];
  shown?: number;
}) => {
  const pill = (
    <span className={cx(typePillStyle, className)} data-type-pill>
      {types ? typePillWords(types, shown) : children}
    </span>
  );
  return types && types.length > shown ? (
    <Tooltip content={types.join(", ")}>{pill}</Tooltip>
  ) : (
    pill
  );
};
