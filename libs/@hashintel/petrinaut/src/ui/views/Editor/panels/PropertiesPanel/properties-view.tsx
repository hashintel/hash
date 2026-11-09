import { use } from "react";

import { ActiveNetContext } from "../../../../../react/state/active-net-context";
import { SDCPNContext } from "../../../../../react/state/sdcpn-context";
import { SelectedItemProperties } from "./selected-item-properties";

/**
 * The properties of whatever is selected. Keyed by net, so switching nets
 * or subnets starts its sections afresh.
 */
export const PropertiesView: React.FC = () => {
  const { petriNetId } = use(SDCPNContext);
  const { activeSubnetId } = use(ActiveNetContext);

  return (
    <SelectedItemProperties
      key={JSON.stringify([petriNetId, activeSubnetId])}
    />
  );
};
