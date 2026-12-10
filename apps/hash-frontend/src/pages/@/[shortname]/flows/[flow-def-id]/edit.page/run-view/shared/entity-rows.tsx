import { Fragment } from "react";

import { Icon } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";

import { getEntityDisplay } from "./run-entities";

import type { RunEntities } from "./run-entities";

const rows = css({ display: "flex", flexDirection: "column", gap: "1" });
const row = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  width: "full",
  p: "1.5",
  borderRadius: "md",
  borderWidth: "1px",
  borderStyle: "solid",
  borderColor: "bd.subtle",
  bg: "[transparent]",
  color: "fg.body",
  textAlign: "left",
});
const openableRow = css({
  cursor: "pointer",
  _hover: { bg: "bg.subtle" },
  _focusVisible: { bg: "bg.subtle" },
});
const thumbnail = css({
  display: "flex",
  flexShrink: "0",
  alignItems: "center",
  justifyContent: "center",
  width: "8",
  height: "8",
  overflow: "hidden",
  borderRadius: "sm",
  bg: "bg.subtle",
  color: "fg.muted",
});
const thumbnailImage = css({
  width: "full",
  height: "full",
  objectFit: "cover",
});
const rowText = css({
  display: "flex",
  flexDirection: "column",
  flex: "1",
  minWidth: "0",
});
const rowTitle = css({
  textStyle: "sm",
  color: "fg.heading",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});
const rowMeta = css({
  textStyle: "xs",
  color: "fg.subtle",
  overflow: "hidden",
  textOverflow: "ellipsis",
  whiteSpace: "nowrap",
});
const openIcon = css({ display: "flex", color: "fg.subtle" });
const typeIconSize = css({ width: "4", height: "4" });
const typeEmoji = css({ textStyle: "sm", lineHeight: "none" });

/** An entity type's icon, as the rest of HASH draws it: an image URL in the text colour, or an emoji. */
const TypeIcon = ({ icon }: { icon: string }) =>
  /^(https?:\/\/|\/)/.test(icon) ? (
    <span
      aria-hidden
      className={typeIconSize}
      /* The URL is the type's, so it can't be a class. */
      style={{
        backgroundColor: "currentColor",
        mask: `url("${icon}") no-repeat center / contain`,
      }}
    />
  ) : (
    <span aria-hidden className={typeEmoji}>
      {icon}
    </span>
  );

/** Entities a run got or gave, a row each, which opens it. */
export const EntityRows = ({
  entities: { entities, typesMap, loading, failed },
  onOpen,
}: {
  entities: RunEntities;
  /** Opens the entity at this position in `entities`. Without it, the rows don't open. */
  onOpen?: (index: number) => void;
}) => (
  <div className={rows}>
    {entities.map((entity, index) => {
      const { title, meta, icon, typeIcon, imageUrl } = getEntityDisplay(
        entity,
        typesMap,
        { loading, failed },
      );
      const content = (
        <>
          <span className={thumbnail}>
            {imageUrl ? (
              <img src={imageUrl} alt="" className={thumbnailImage} />
            ) : typeIcon ? (
              <TypeIcon icon={typeIcon} />
            ) : (
              <Icon name={icon} size="sm" />
            )}
          </span>
          <span className={rowText}>
            <span className={rowTitle}>{title}</span>
            {meta && <span className={rowMeta}>{meta}</span>}
          </span>
        </>
      );

      return (
        // A list can name the same entity twice, and is only ever shown in this order.
        // eslint-disable-next-line react/no-array-index-key
        <Fragment key={index}>
          {onOpen ? (
            <button
              type="button"
              className={cx(row, openableRow)}
              onClick={() => onOpen(index)}
            >
              {content}
              <span className={openIcon}>
                <Icon name="chevronRight" size="sm" />
              </span>
            </button>
          ) : (
            <div className={row}>{content}</div>
          )}
        </Fragment>
      );
    })}
  </div>
);
