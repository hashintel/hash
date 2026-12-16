import { ComponentsPanel } from "./subviews/components-panel";
import { EntitiesHeaderAction, EntitiesTree } from "./subviews/entities-tree";
import { NetNavigationList, NetsHeaderAction } from "./subviews/nets-list";
import {
  SearchContent,
  SearchHeaderAction,
  SearchIcon,
  SearchTitle,
} from "./subviews/search-panel";
import {
  VisualizersHeaderAction,
  VisualizersList,
} from "./subviews/visualizers-list";

import type { SubView } from "../../../../sub-view/types";

const entitiesTreeSubView: SubView = {
  id: "entities-tree",
  title: "Entities",
  component: EntitiesTree,
  headerAction: EntitiesHeaderAction,
  main: true,
};

const visualizersListSubView: SubView = {
  id: "visualizers-list",
  title: "Visualizers",
  tooltip:
    "Pictures of your own that draw the whole state of the open net. Open one to edit its code and see it in place of the canvas. A component's first visualizer also shows on the cards of its instances.",
  component: VisualizersList,
  headerAction: VisualizersHeaderAction,
  headerActionMutates: true,
};

const netsListSubView: SubView = {
  id: "nets-list",
  title: "Nets",
  tooltip:
    "View the root net and the document's components. Mark a component's places as ports, then place instances of it in the root net.",
  component: NetNavigationList,
  headerAction: NetsHeaderAction,
  headerActionMutates: true,
};

const componentsSubView: SubView = {
  id: "components",
  title: "Components",
  tooltip:
    "The components of the libraries this editor offers. Click one, then the canvas, to place an instance of it, or drag it onto the canvas.",
  component: ComponentsPanel,
};

/**
 * The sub-views the sidebar lists. Visualizers belong to the token types
 * extension, a net's as a place's. The Nets list and the Components panel are
 * part of the composition interface. The Components panel lists the libraries
 * on offer, and is all an editor that only composes has to show.
 */
export const leftSidebarSubViews = ({
  composesOnly,
  compositionInterfaceOn,
  offersLibraries,
  visualizersOn,
}: {
  composesOnly: boolean;
  compositionInterfaceOn: boolean;
  offersLibraries: boolean;
  visualizersOn: boolean;
}): SubView[] => [
  ...(composesOnly ? [] : [entitiesTreeSubView]),
  ...(visualizersOn && !composesOnly ? [visualizersListSubView] : []),
  ...(compositionInterfaceOn && !composesOnly ? [netsListSubView] : []),
  ...(compositionInterfaceOn && offersLibraries ? [componentsSubView] : []),
];

export const searchSubView: SubView = {
  id: "search",
  title: "Search",
  icon: SearchIcon,
  component: SearchContent,
  titleComponent: SearchTitle,
  headerAction: SearchHeaderAction,
  main: true,
};
