import { upperFirst } from "lodash";
import { useState } from "react";

import { Button, Chip, Form } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { getKindLabel } from "../shared/value-display";
import { ValueName } from "../shared/value-name";
import { UsedInButton, UsedInRows } from "./shared/used-in";

import type { ValueUse } from "../shared/value-uses";
import type { PayloadKind } from "@local/hash-isomorphic-utils/flows/types";

/*
 * An output that isn't a flow output shows its star only while its row is hovered or focused, keeping its place so
 * "Used in" doesn't move. The row's root is `display: contents` in a `Form.Section`, which `:hover` and
 * `:focus-within` don't mind, as they match by the tree, not by boxes.
 */
const outputRow = css({
  "& [data-flow-output='false']": { opacity: "0" },
  "&:hover [data-flow-output]": { opacity: "1" },
  "&:focus-within [data-flow-output]": { opacity: "1" },
});
const flowOutputToggle = css({ display: "flex" });
/* Lighter than a form's labels, so it doesn't outweigh the section's heading. */
const outputName = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  fontWeight: "normal",
});
/* The open rows' tiles start 16px in from the output's name, so that the rows read as belonging to it. */
const openRows = css({ display: "block", paddingLeft: "[30px]" });

/**
 * A value a step gives: its name and type, then "Used in" when steps use it, which opens a row per step.
 *
 * Given `flowOutput`, a star before "Used in" marks or unmarks the value as one of the flow's outputs, which show in
 * its runs' results. With `showsKind`, its type is also named in a chip after its name.
 */
export const OutputField = ({
  name,
  showsKind = false,
  shape,
  valueUses,
  flowOutput,
  onSelectStep,
}: {
  name: string;
  showsKind?: boolean;
  shape: { payloadKind: PayloadKind; array: boolean } | null;
  valueUses: ValueUse[];
  flowOutput?: { marked: boolean; onToggle: () => void };
  onSelectStep: (stepId: string) => void;
}) => {
  const [open, setOpen] = useState(false);

  return (
    <Form.Field
      className={outputRow}
      layout="inline"
      inputAlign="end"
      as="legend"
      label={
        <span className={outputName}>
          <ValueName name={name} shape={shape} />
          {showsKind && shape && (
            <Chip size="xs" variant="soft">
              {upperFirst(getKindLabel(shape))}
            </Chip>
          )}
        </span>
      }
      descriptionBottom={
        open &&
        valueUses.length > 0 && (
          <span className={openRows}>
            <UsedInRows valueUses={valueUses} onSelectStep={onSelectStep} />
          </span>
        )
      }
    >
      {flowOutput && (
        <span data-flow-output={flowOutput.marked} className={flowOutputToggle}>
          <Button
            variant="ghost"
            size="sm"
            iconName={flowOutput.marked ? "starFilled" : "star"}
            tooltip="Show in run results"
            aria-pressed={flowOutput.marked}
            onClick={flowOutput.onToggle}
          />
        </span>
      )}
      {valueUses.length > 0 && (
        <UsedInButton
          valueUses={valueUses}
          open={open}
          onToggle={() => setOpen(!open)}
        />
      )}
    </Form.Field>
  );
};
