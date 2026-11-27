import { use } from "react";

import { Select } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import { timeUnitNames, timeUnits } from "@hashintel/petrinaut-core";

import { useTimeUnit } from "../../../../../../react/document/use-time-unit";
import { usePetrinautMutations } from "../../../../../../react/editing/use-petrinaut-mutations";
import {
  mutationBlockedBy,
  useReadOnlyReason,
} from "../../../../../../react/editing/use-read-only-reason";
import { SimulationContext } from "../../../../../../react/simulation/context";

const rootStyle = css({
  display: "flex",
  flexDirection: "column",
  gap: "3",
  maxWidth: "[640px]",
});

const introStyle = css({
  margin: "[0]",
  fontSize: "xs",
  lineHeight: "[1.4]",
  color: "neutral.s100",
});

const settingStyle = css({
  display: "grid",
  gridTemplateColumns: "[160px minmax(0, 1fr)]",
  columnGap: "3",
  rowGap: "1",
  alignItems: "center",
});

const labelStyle = css({
  fontSize: "sm",
  fontWeight: "medium",
  color: "neutral.s120",
});

const noteStyle = css({
  gridColumn: "2",
  margin: "[0]",
  fontSize: "xs",
  lineHeight: "[1.4]",
  color: "neutral.s100",
});

const TIME_UNIT_ID = "net-settings-time-unit";

const timeUnitItems = timeUnits.map((timeUnit) => ({
  value: timeUnit,
  text: timeUnitNames[timeUnit].title,
}));

/**
 * What the document says of the net as a whole: its root and every component
 * defined in it. Each setting is saved with the document, and none belongs to
 * a run.
 */
export const NetSettingsContent: React.FC = () => {
  const timeUnit = useTimeUnit();
  const { setTimeUnit } = usePetrinautMutations();
  const readOnlyReason = useReadOnlyReason();
  const { clock } = use(SimulationContext);
  const { singular, plural } = timeUnitNames[timeUnit];

  return (
    <div className={rootStyle}>
      <p className={introStyle}>
        Saved with the net, and the same for the net and every component in it.
      </p>
      <div className={settingStyle}>
        <label htmlFor={TIME_UNIT_ID} className={labelStyle}>
          Time unit
        </label>
        <Select
          htmlForId={TIME_UNIT_ID}
          size="sm"
          width="fitContent"
          required
          value={timeUnit}
          items={timeUnitItems}
          onChange={(next) => {
            const picked = timeUnits.find((candidate) => candidate === next);
            if (picked !== undefined) {
              setTimeUnit({ timeUnit: picked });
            }
          }}
          disabled={mutationBlockedBy("setTimeUnit", readOnlyReason) !== null}
        />
        <p className={noteStyle}>
          What one unit of model time stands for. A stochastic rate of 2 fires
          twice per {singular}, a differential equation returns a change per{" "}
          {singular}, and a run counts its time in {plural}. Changing the unit
          converts no number.
        </p>
        {clock === "steps" ? (
          <p className={noteStyle} role="note">
            This net is untimed, so its runs count steps. The unit applies once
            a transition has a stochastic rate or a place has dynamics.
          </p>
        ) : null}
      </div>
    </div>
  );
};
