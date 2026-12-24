import { useEffect, useId, useState } from "react";

import { Button, Icon } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";
import { generateFlowTriggersPath } from "@local/hash-isomorphic-utils/flows/frontend-paths";

import { useGetOwnerForEntity } from "../../../../../../../../components/hooks/use-get-owner-for-entity";
import { getBrowserTimeZone } from "../../../../../../../shared/schedule-repeat";
import { triggerIcon } from "./shared/trigger-icon";
import { getTriggerDetails } from "./trigger-rows/trigger-details";

import type { TriggerRow } from "../../shared/flow-triggers";
import type { EntityId } from "@blockprotocol/type-system";

/* Its fill reaches 8px past its content, which stays in line with the rest of the panel. */
const row = css({
  position: "relative",
  display: "flex",
  alignItems: "center",
  gap: "2",
  minHeight: "10",
  mx: "-2",
  px: "2",
  borderRadius: "md",
  textStyle: "sm",
  _hover: { bg: "bg.subtle" },
});
/* A step darker than the hover, as in the design. */
const expandedRow = css({ "&, &:hover": { bg: "neutral.a35" } });
/* Its hit area covers the whole row, under the pencil. */
const toggle = css({
  display: "flex",
  flex: "1",
  alignItems: "center",
  gap: "3",
  minWidth: "0",
  textAlign: "left",
  color: "fg.heading",
  cursor: "pointer",
  outline: "none",
  _after: {
    content: '""',
    position: "absolute",
    inset: "0",
    borderRadius: "md",
  },
  "&:focus-visible::after": {
    outlineWidth: "2px",
    outlineStyle: "solid",
    outlineColor: "neutral.s80",
  },
});
const text = css({ minWidth: "0", truncate: true });
const status = css({ color: "fg.muted" });
/* Above the toggle's hit area. The margin takes off the button's padding, so its icon is 8px from the status. */
const pencil = css({
  position: "relative",
  zIndex: "[1]",
  mr: "-1",
  color: "fg.subtle",
});
const details = css({
  display: "grid",
  /* The panel's column of labels. */
  gridTemplateColumns: "minmax(88px, 30%) minmax(0, 1fr)",
  columnGap: "2",
  rowGap: "2.5",
  m: "0",
  pt: "3",
  pb: "5",
  textStyle: "sm",
});
const detail = css({ display: "contents" });
const detailLabel = css({ color: "fg.subtle" });
const detailValue = css({
  m: "0",
  color: "fg.heading",
  overflowWrap: "anywhere",
});

const minuteMs = 60_000;

const TriggerDetails = ({
  id,
  trigger,
}: {
  id: string;
  trigger: TriggerRow;
}) => {
  const getOwner = useGetOwnerForEntity();
  const { shortname } = getOwner({ entityId: trigger.entityId });

  /* Kept current, so a run that has started isn't still the next one. */
  const [now, setNow] = useState(() => new Date());

  useEffect(() => {
    const interval = setInterval(() => setNow(new Date()), minuteMs);

    return () => clearInterval(interval);
  }, []);

  const lines = [
    ...getTriggerDetails(trigger, {
      now,
      viewerTimeZone: getBrowserTimeZone(),
    }),
    /* Blank until the webs' names have loaded. */
    ...(shortname === "" ? [] : [{ label: "Web", value: `@${shortname}` }]),
  ];

  return (
    <dl id={id} className={details}>
      {lines.map(({ label, value }) => (
        <div key={label} className={detail}>
          <dt className={detailLabel}>{label}</dt>
          <dd className={detailValue}>{value}</dd>
        </div>
      ))}
    </dl>
  );
};

/** A trigger's row. Clicking it shows its details under it, and a pencil that goes to its form on the Triggers page. */
const TriggerRowItem = ({
  trigger,
  flowDefinitionEntityId,
  expanded,
  onToggle,
}: {
  trigger: TriggerRow;
  flowDefinitionEntityId: EntityId;
  expanded: boolean;
  onToggle: () => void;
}) => {
  const detailsId = useId();
  const statusId = useId();

  return (
    <div>
      <div className={cx(row, expanded && expandedRow)}>
        <button
          type="button"
          className={toggle}
          aria-expanded={expanded}
          aria-controls={expanded ? detailsId : undefined}
          aria-describedby={statusId}
          onClick={onToggle}
        >
          <span className={triggerIcon}>
            <Icon name="calendarClock" size="sm" />
          </span>
          <span className={text} title={trigger.text}>
            {trigger.text}
          </span>
        </button>
        {expanded && (
          <Button
            variant="ghost"
            tone="neutral"
            size="xxs"
            iconName="pencil"
            className={pencil}
            aria-label={`Edit ${trigger.text}`}
            tooltip="Edit trigger"
            href={generateFlowTriggersPath({
              flowDefinitionEntityId,
              editTriggerEntityId: trigger.entityId,
            })}
          />
        )}
        <span id={statusId} className={status}>
          {trigger.on ? "On" : "Off"}
        </span>
      </div>
      {expanded && <TriggerDetails id={detailsId} trigger={trigger} />}
    </div>
  );
};

/** The triggers' rows, at most one of them expanded. */
export const TriggerRows = ({
  rows,
  flowDefinitionEntityId,
}: {
  rows: TriggerRow[];
  flowDefinitionEntityId: EntityId;
}) => {
  const [expandedEntityId, setExpandedEntityId] = useState<EntityId | null>(
    null,
  );

  return rows.map((trigger) => {
    const expanded = trigger.entityId === expandedEntityId;

    return (
      <TriggerRowItem
        key={trigger.entityId}
        trigger={trigger}
        flowDefinitionEntityId={flowDefinitionEntityId}
        expanded={expanded}
        onToggle={() => setExpandedEntityId(expanded ? null : trigger.entityId)}
      />
    );
  });
};
