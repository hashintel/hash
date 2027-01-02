/**
 * @layerRoot ui.views.editor.left-sidebar
 * @role Lists the entities of a net, as a tree or as definitions, with the nets and the library components of the document, as sections in the left panel
 *
 * Also imported by the preview: `subviews/nets-list.tsx`.
 */

import { use } from "react";

import { css } from "@hashintel/ds-helpers/css";

import { CompositionContext } from "../../../../../react/document/composition-context";
import { useComposesOnly } from "../../../../../react/document/use-composes-only";
import {
  listsDefinitions,
  useEditorFields,
  useEditorState,
} from "../../../../../react/state/editor-context";
import { useIsCompositionInterfaceOn } from "../../../../../react/state/use-is-composition-interface-on";
import { KeptState } from "../../../../shared/kept-state";
import { VerticalSubViewsContainer } from "../../../../sub-view/vertical-sub-views-container";
import { FocusRoot, FocusStack } from "../../../../worksheet/focus-stack";
import { DockedPanel } from "../../shared/docked-panel";
import { leftSidebarSubViews } from "./sub-views";
import { EntitiesListProvider } from "./subviews/entities-tree";

const glassPanelBaseStyle = css({
  position: "absolute",
  zIndex: "[calc(var(--z-index-sticky) - 1)]",
  top: "0",
  left: "0",
  bottom: "0",
  borderRightWidth: "thin",
  boxSizing: "border-box",
});

const contentStyle = css({
  display: "flex",
  flexDirection: "column",
  height: "full",
  overflow: "hidden",
});

/**
 * LeftSideBar displays tools and content panels.
 * Visibility is controlled by the TopBar's sidebar toggle.
 * Resizable from the right edge.
 */
export const LeftSideBar: React.FC = () => {
  const { isLeftSidebarOpen: isOpen, isSearchOpen } = useEditorFields(
    "isLeftSidebarOpen",
    "isSearchOpen",
  );
  const { offered } = use(CompositionContext);
  const composesOnly = useComposesOnly();
  const isCompositionInterfaceOn = useIsCompositionInterfaceOn();
  const sidebarListsDefinitions = useEditorState(listsDefinitions);

  const isVisible = isOpen || isSearchOpen;

  const sidebarSubViews = leftSidebarSubViews({
    composesOnly,
    compositionInterfaceOn: isCompositionInterfaceOn,
    offersLibraries: offered.length > 0,
    listsDefinitions: sidebarListsDefinitions,
  });

  return (
    // Above the panel, which unmounts when it closes: the text searched for,
    // the collapsed groups and the scroll offsets are there when it opens
    // again.
    <EntitiesListProvider>
      <KeptState>
        <DockedPanel
          panel="leftSidebar"
          isOpen={isVisible}
          className={glassPanelBaseStyle}
        >
          <div className={contentStyle}>
            {/* One vertical focus flow joins the search input in the header
                with the lists below it. */}
            <FocusRoot>
              <FocusStack axis="vertical">
                <VerticalSubViewsContainer
                  name="left-sidebar"
                  subViews={sidebarSubViews}
                  compact
                />
              </FocusStack>
            </FocusRoot>
          </div>
        </DockedPanel>
      </KeptState>
    </EntitiesListProvider>
  );
};
