import { use } from "react";

import { Button } from "@hashintel/ds-components";

import { ActiveNetContext } from "../../../../../react/state/active-net-context";
import { EditorContext } from "../../../../../react/state/editor-context";
import { SDCPNContext } from "../../../../../react/state/sdcpn-context";
import {
  usePanelTarget,
  usePropertiesTarget,
} from "../../../../../react/state/use-selection";
import { PinIcon } from "../../../../components/pin-icon";
import { ItemProperties } from "./selected-item-properties";

/**
 * The properties of the pinned item, or of whatever is selected. Keyed by
 * net, so switching nets or subnets starts its sections afresh.
 */
export const PropertiesView: React.FC = () => {
  const { petriNetId } = use(SDCPNContext);
  const { activeSubnetId } = use(ActiveNetContext);
  const target = usePropertiesTarget();

  return (
    <ItemProperties
      key={JSON.stringify([petriNetId, activeSubnetId])}
      target={target}
    />
  );
};

/**
 * Pins the panel to the item it shows, so it stays while other items are
 * selected; pressed again, the panel follows the selection once more.
 */
export const PropertiesHeaderAction: React.FC = () => {
  const { pinnedPropertiesItem, setPinnedPropertiesItem } = use(EditorContext);
  const selectionTarget = usePanelTarget();
  const pinned = pinnedPropertiesItem !== null;
  const canPin = pinned || selectionTarget.kind === "single";

  if (!canPin) {
    return null;
  }

  return (
    <Button
      size="xxs"
      variant={pinned ? "solid" : "ghost"}
      tone="neutral"
      aria-label={pinned ? "Unpin properties" : "Pin properties to this item"}
      aria-pressed={pinned}
      tooltip={
        pinned
          ? "Unpin: follow the selection again"
          : "Pin: keep this item while selecting others"
      }
      onClick={() =>
        setPinnedPropertiesItem(
          pinned
            ? null
            : selectionTarget.kind === "single"
              ? selectionTarget.item
              : null,
        )
      }
    >
      <PinIcon />
    </Button>
  );
};
