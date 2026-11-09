import { use } from "react";

import { Button } from "@hashintel/ds-components";
import { generatePetrinautId } from "@hashintel/petrinaut-core";

import { usePetrinautMutations } from "../../../../../../../react/hooks/use-petrinaut-mutations";
import { ActiveNetContext } from "../../../../../../../react/state/active-net-context";
import { EditorContext } from "../../../../../../../react/state/editor-context";
import { SDCPNContext } from "../../../../../../../react/state/sdcpn-context";
import { useIsReadOnly } from "../../../../../../../react/state/use-is-read-only";
import { UI_MESSAGES } from "../../../../../../constants/ui-messages";

import type { AddAction } from "./add-action";

/** Adds a global parameter named after its place in the list. */
export const useAddParameterAction = (): AddAction => {
  const {
    activeNet: { parameters },
  } = use(ActiveNetContext);
  const { extensions } = use(SDCPNContext);
  const { addParameter } = usePetrinautMutations();
  const { selectItem } = use(EditorContext);

  const isReadOnly = useIsReadOnly();
  const isDisabled = isReadOnly || !extensions.parameters;
  let tooltip = "Add parameter";
  if (isReadOnly) {
    tooltip = UI_MESSAGES.READ_ONLY_MODE;
  } else if (!extensions.parameters) {
    tooltip = UI_MESSAGES.EXTENSION_UNAVAILABLE;
  }

  const handleAddParameter = () => {
    if (!extensions.parameters) {
      return;
    }
    const name = `param${parameters.length + 1}`;
    const id = generatePetrinautId();
    addParameter({
      id,
      name: `Parameter ${parameters.length + 1}`,
      variableName: name,
      type: "real",
      defaultValue: "0",
    });
    selectItem({ type: "parameter", id });
  };

  return { run: handleAddParameter, disabled: isDisabled, tooltip };
};

/** Adds a global parameter from the tree's Parameters group header. */
export const AddParameterAction: React.FC = () => {
  const { run, disabled, tooltip } = useAddParameterAction();
  return (
    <Button
      aria-label="Add parameter"
      size="xs"
      variant="ghost"
      disabled={disabled}
      tooltip={tooltip}
      iconName="plus"
      onClick={run}
    />
  );
};
