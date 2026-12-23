import { upperFirst } from "lodash";
import { useState } from "react";

import {
  EllipsisMenu,
  Form,
  Icon,
  Select,
  Toggle,
} from "@hashintel/ds-components";
import { css, cva, cx } from "@hashintel/ds-helpers/css";

import { RenameInput } from "../shared/rename-input";
import {
  getFlowInputLabel,
  getKindIcon,
  getKindLabel,
} from "../shared/value-display";
import { flowInputTypes } from "./input-sources";
import { UsedInButton, UsedInRows } from "./shared/used-in";

import type { ValueUse } from "../shared/value-uses";
import type { FlowEditor } from "@local/hash-isomorphic-utils/flows/flow-editor";
import type { FlowInputDefinition } from "@local/hash-isomorphic-utils/flows/types";

const row = css({
  display: "flex",
  flexDirection: "column",
  gap: "2",
  "& + &": {
    marginTop: "1",
    paddingTop: "3",
    borderTopWidth: "1px",
    borderTopStyle: "solid",
    borderTopColor: "bd.subtle",
  },
});
/* The gap leaves the name's frame, which reaches 8px past its text when hovered, clear of the tile. */
const titleRow = css({
  display: "flex",
  alignItems: "center",
  gap: "3",
  minWidth: "0",
});
/* The neutral step tile, with an icon the size of the one in "Add input". */
const typeTile = css({
  display: "flex",
  flexShrink: "0",
  alignItems: "center",
  justifyContent: "center",
  width: "6",
  height: "6",
  borderRadius: "sm",
  bg: "bg.subtle",
  color: "fg.muted",
});
const spacer = css({ flex: "1" });
/*
 * Shown while the row is hovered or holds focus, always where there is no hover, and while the menu is open, as its
 * items take focus out of the row.
 */
const actions = cva({
  base: {
    display: "flex",
    flexShrink: "0",
    alignItems: "center",
    opacity: "0",
    _groupHover: { opacity: "1" },
    _groupFocusWithin: { opacity: "1" },
    "@media (hover: none)": { opacity: "1" },
  },
  variants: { menuOpen: { true: { opacity: "1" } } },
});
/* The tile's width and the gap after it, so the fields start under the name. */
const fields = css({
  paddingLeft: "9",
  /* Fields 30px high, as Salt's `md` are, with `sm` text to match their labels. */
  "& [data-part='form-field']": { leading: "[1.25]" },
  /* Quieter than a form's labels, as these fields belong to the input named above them. */
  "& [data-part='form-field'] label": {
    color: "fg.muted",
    fontWeight: "normal",
  },
});
/* Pulled out by the button's padding, so its words start where the fields' labels do. */
const usedIn = css({
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: "1",
  marginTop: "3",
  marginLeft: "-1.5",
});

type FlowInputType = Pick<FlowInputDefinition, "payloadKind" | "array">;

const getTypeKey = ({ payloadKind, array }: FlowInputType) =>
  `${payloadKind}${array ? "[]" : ""}`;

const getTypeLabel = (type: FlowInputType) => upperFirst(getKindLabel(type));

/**
 * A flow input on Start, as a row: its label, type and whether it's required, which can all be changed, and the steps
 * that use it. Renaming changes only the label: steps refer to the input by its name.
 */
export const FlowInputCard = ({
  editor,
  input,
  valueUses,
  autoFocus,
  onSelectStep,
}: {
  editor: FlowEditor;
  input: FlowInputDefinition;
  valueUses: ValueUse[];
  /** Whether its label is ready to type in, as for an input just added. */
  autoFocus: boolean;
  onSelectStep: (stepId: string) => void;
}) => {
  const [usesOpen, setUsesOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  const { name, payloadKind, array, required } = input;
  const label = getFlowInputLabel(input);
  const type = { payloadKind, array };
  /* An input of a type that can't be typed in, e.g. one added from a step's input, keeps it until it's changed. */
  const types = flowInputTypes.some(
    (option) => getTypeKey(option) === getTypeKey(type),
  )
    ? flowInputTypes
    : [...flowInputTypes, type];

  return (
    <section className={cx("group", row)} aria-label={label}>
      <div className={titleRow}>
        <span className={typeTile}>
          <Icon name={getKindIcon(type)} size="sm" />
        </span>
        <RenameInput
          value={label}
          autoFocus={autoFocus}
          ariaLabel="Input name"
          editIcon={false}
          onRename={(renamed) =>
            editor.updateFlowInput(name, { label: renamed })
          }
        />
        <span className={spacer} />
        <span className={actions({ menuOpen })}>
          <EllipsisMenu
            variant="ghost"
            size="xxs"
            onOpen={setMenuOpen}
            items={[
              {
                id: "remove",
                text: "Remove input",
                icon: "trash",
                tone: "error",
                onClick: () => editor.removeFlowInput(name),
              },
            ]}
          />
        </span>
      </div>
      <Form.Section className={fields}>
        <Form.Field layout="inline" label="Type" size="sm">
          <Select
            size="sm"
            required
            items={types.map((option) => ({
              value: getTypeKey(option),
              text: getTypeLabel(option),
            }))}
            value={getTypeKey(type)}
            onChange={(key) => {
              const picked = types.find((option) => getTypeKey(option) === key);

              if (picked) {
                editor.updateFlowInput(name, picked);
              }
            }}
          />
        </Form.Field>
        <Form.Field layout="inline" label="Required" size="sm">
          <Toggle
            size="sm"
            value={required}
            onChange={(checked) =>
              editor.updateFlowInput(name, { required: checked })
            }
          />
        </Form.Field>
        {valueUses.length > 0 && (
          <div className={usedIn}>
            <UsedInButton
              valueUses={valueUses}
              open={usesOpen}
              onToggle={() => setUsesOpen(!usesOpen)}
            />
            {usesOpen && (
              <UsedInRows valueUses={valueUses} onSelectStep={onSelectStep} />
            )}
          </div>
        )}
      </Form.Section>
    </section>
  );
};
