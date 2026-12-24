import { ComponentsPanel } from "./subviews/components-panel";
import {
  EntitiesDefinitions,
  EntitiesHeaderAction,
  EntitiesTitle,
  EntitiesTree,
} from "./subviews/entities-tree";
import { NetNavigationList, NetsHeaderAction } from "./subviews/nets-list";

import type { SubView } from "../../../../sub-view/types";

/** The header the two lists of the entities share: the mode switch and the search. */
const entitiesHeader = {
  title: "Entities",
  titleComponent: EntitiesTitle,
  headerAction: EntitiesHeaderAction,
  main: true,
} satisfies Partial<SubView>;

const entitiesTreeSubView: SubView = {
  ...entitiesHeader,
  id: "entities-tree",
  component: EntitiesTree,
};

const entitiesDefinitionsSubView: SubView = {
  ...entitiesHeader,
  id: "entities-definitions",
  component: EntitiesDefinitions,
  // The cells draw their connections in gutters of their own.
  noPadding: true,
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
 * The sub-views the sidebar lists. The entities of the net come first, as a
 * tree or as definitions. The Nets list and the Components panel are part of
 * the composition interface. The Components panel lists the libraries on
 * offer, and is all an editor that only composes has to show.
 */
export const leftSidebarSubViews = ({
  composesOnly,
  compositionInterfaceOn,
  offersLibraries,
  listsDefinitions,
}: {
  composesOnly: boolean;
  compositionInterfaceOn: boolean;
  offersLibraries: boolean;
  listsDefinitions: boolean;
}): SubView[] => [
  ...(composesOnly
    ? []
    : [listsDefinitions ? entitiesDefinitionsSubView : entitiesTreeSubView]),
  ...(compositionInterfaceOn && !composesOnly ? [netsListSubView] : []),
  ...(compositionInterfaceOn && offersLibraries ? [componentsSubView] : []),
];
