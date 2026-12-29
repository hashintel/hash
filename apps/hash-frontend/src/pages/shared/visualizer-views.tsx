import {
  faListTree,
  FontAwesomeIcon,
  ListRegularIcon,
} from "@hashintel/design-system";

import { ChartNetworkRegularIcon } from "../../shared/icons/chart-network-regular-icon";
import { GridSolidIcon } from "../../shared/icons/grid-solid-icon";

import type { IconName } from "@hashintel/ds-components";
import type { ReactElement } from "react";

/**
 * `NetworkGraph` is the new Atlas-tiled graph view. It sits alongside the
 * existing `Graph` view during the transition and will eventually replace it.
 */
export type VisualizerView = "Table" | "Graph" | "Grid" | "NetworkGraph";

export type ViewLayout = VisualizerView | "Nested" | "Flat";

const graph = {
  label: "Graph",
  tooltip: "Graph view",
  iconName: "diagramNodes",
  icon: <ChartNetworkRegularIcon sx={{ fontSize: 16 }} />,
} as const;

const listIcon = <ListRegularIcon sx={{ fontSize: 16 }} />;

export const viewLayouts: Record<
  ViewLayout,
  {
    label: string;
    tooltip: string;
    iconName: IconName;
    icon: ReactElement;
  }
> = {
  Table: {
    label: "Table",
    tooltip: "Table view",
    iconName: "list",
    icon: listIcon,
  },
  Graph: graph,
  NetworkGraph: graph,
  Grid: {
    label: "Grid",
    tooltip: "Grid view",
    iconName: "grid",
    icon: <GridSolidIcon sx={{ fontSize: 14 }} />,
  },
  Nested: {
    label: "Nested",
    tooltip: "Nested List",
    iconName: "listTree",
    icon: <FontAwesomeIcon icon={{ icon: faListTree }} />,
  },
  Flat: {
    label: "Flat",
    tooltip: "Flat List",
    iconName: "list",
    icon: listIcon,
  },
};
