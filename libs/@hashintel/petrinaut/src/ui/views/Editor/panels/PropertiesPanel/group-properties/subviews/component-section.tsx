import { use, useState } from "react";

import { Button, Form, NumberInput } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";
import { maxGroupCopies, planGroupExtraction } from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../../../../../../../react/document/active-net-context";
import { SDCPNContext } from "../../../../../../../react/document/sdcpn-context";
import { useIsReadOnly } from "../../../../../../../react/editing/use-is-read-only";
import { usePetrinautCommands } from "../../../../../../../react/editing/use-petrinaut-commands";
import { useEditorActions } from "../../../../../../../react/state/editor-context";
import { useIsCompositionInterfaceOn } from "../../../../../../../react/state/use-is-composition-interface-on";
import { problemTextStyle } from "../../../../../../shared/problem-severity";
import { Section } from "../../../../../../shared/section";
import { hintTextStyle } from "../../../../shared/hint-text";
import { UI_MESSAGES } from "../../../../shared/ui-messages";
import { useGroup } from "../context";

const problemStyle = css({
  fontSize: "xs",
  lineHeight: "[1.4]",
  paddingY: "1",
});

const actionsStyle = css({
  display: "flex",
  alignItems: "flex-end",
  gap: "3",
  paddingTop: "2",
});

/**
 * Turns the group into a component of the document, placed back as one
 * instance or as several copies that share the places around the group. It
 * says first what stands in the way, and what the component cannot keep.
 * Shown where the editor has components switched on.
 */
export const GroupComponentSection: React.FC = () => {
  const group = useGroup();
  const { activeNet } = use(ActiveNetContext);
  const { petriNetDefinition } = use(SDCPNContext);
  const compositionOn = useIsCompositionInterfaceOn();
  const { convertGroupToComponent } = usePetrinautCommands();
  const { selectItem } = useEditorActions();
  const isReadOnly = useIsReadOnly();
  const [copies, setCopies] = useState(1);

  const plan = compositionOn
    ? planGroupExtraction(activeNet, group.id, {
        copies,
        scenarios: petriNetDefinition.scenarios,
        metrics: petriNetDefinition.metrics,
      })
    : null;
  if (plan === null) {
    return null;
  }
  const refused = plan.problems.some(({ severity }) => severity === "error");

  return (
    <Section
      title="Component"
      tooltip="A component is a net of its own that this net holds instances of. The places around the group stay here, and each instance is fused with them."
    >
      <div className={hintTextStyle}>
        Turn this group into a component, placed back as one instance or as
        several copies that share the places around it.
      </div>
      {plan.problems.map((problem) => (
        <div
          key={problem.message}
          className={cx(problemStyle, problemTextStyle)}
          data-severity={problem.severity}
        >
          {problem.message}
        </div>
      ))}
      <div className={actionsStyle}>
        <Form.Field label="Copies" size="sm">
          <NumberInput
            aria-label="Copies"
            size="sm"
            width="xs"
            min={1}
            max={maxGroupCopies}
            step={1}
            value={copies}
            disabled={isReadOnly}
            onChange={(next) => {
              if (next !== null && Number.isInteger(next) && next >= 1) {
                setCopies(Math.min(next, maxGroupCopies));
              }
            }}
          />
        </Form.Field>
        <Button
          size="sm"
          variant="subtle"
          disabled={refused || isReadOnly}
          tooltip={isReadOnly ? UI_MESSAGES.READ_ONLY_MODE : undefined}
          onClick={() => {
            const extraction = convertGroupToComponent({
              groupId: group.id,
              copies,
            });
            const [instanceId] = extraction?.instanceIds ?? [];
            if (instanceId !== undefined) {
              selectItem({ type: "componentInstance", id: instanceId });
            }
          }}
        >
          Convert to component
        </Button>
      </div>
    </Section>
  );
};
