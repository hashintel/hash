import { Box, Divider, ListItemText, Menu } from "@mui/material";
import { bindMenu, usePopupState } from "material-ui-popup-state/hooks";
import { useCallback, useMemo } from "react";

import { MenuCheckboxItem } from "@hashintel/design-system";

import { HouseRegularIcon } from "../../../shared/icons/house-regular-icon";
import { FilterPill } from "./filter-pill";

import type { WebId } from "@blockprotocol/type-system";
import type { FunctionComponent } from "react";

export type InternalWeb = {
  webId: WebId;
  name: string;
};

export type WebFilterState = {
  /** Keep explicit IDs in shared URLs even when they coincide with all of the viewer's webs. */
  explicitSelection?: boolean;
  selectedInternalWebIds: Set<WebId>;
  includeOtherWebs: boolean;
};

type WebFilterPillProps = {
  internalWebs: InternalWeb[];
  webState: WebFilterState;
  setWebState: (updater: (prev: WebFilterState) => WebFilterState) => void;
};

const buildLabel = ({
  hasSharedWebs,
  internalWebs,
  selectedInternalWebIds,
  includeOtherWebs,
}: {
  internalWebs: InternalWeb[];
  selectedInternalWebIds: Set<WebId>;
  hasSharedWebs: boolean;
  includeOtherWebs: boolean;
}): string => {
  const selectedWebs = internalWebs.filter(({ webId }) =>
    selectedInternalWebIds.has(webId),
  );
  const selectedCount = selectedWebs.length;
  const totalCount = internalWebs.length;
  const allSelected = selectedCount === totalCount && !hasSharedWebs;
  const selectedWebName =
    selectedCount === 1 ? selectedWebs[0]!.name : undefined;

  if (includeOtherWebs) {
    if (allSelected) {
      return "any";
    }
    if (selectedCount === 0) {
      return "Public only";
    }
    if (selectedWebName) {
      return `Public + ${selectedWebName}`;
    }
    return `Public + ${selectedCount} webs`;
  }

  if (allSelected) {
    return totalCount === 1 ? (selectedWebName ?? "yours") : "any of yours";
  }

  if (selectedCount === 0) {
    return "none";
  }
  if (selectedWebName) {
    return selectedWebName;
  }
  return hasSharedWebs
    ? `${selectedCount} webs`
    : `${selectedCount} of ${totalCount}`;
};

export const WebFilterPill: FunctionComponent<WebFilterPillProps> = ({
  internalWebs,
  webState,
  setWebState,
}) => {
  const popupState = usePopupState({
    variant: "popover",
    popupId: "entities-visualizer-web-filter-pill",
  });

  const webItems = useMemo(() => {
    const known = new Set(internalWebs.map(({ webId }) => webId));
    const sharedWebs = [...webState.selectedInternalWebIds].filter(
      (id) => !known.has(id),
    );
    return [
      ...internalWebs,
      ...sharedWebs.map((webId) => ({
        webId,
        name: `Shared web · ${webId.slice(0, 8)}`,
      })),
    ];
  }, [internalWebs, webState.selectedInternalWebIds]);

  const toggleInternalWeb = useCallback(
    (webId: WebId) => {
      setWebState((prev) => {
        const next = new Set(prev.selectedInternalWebIds);
        if (next.has(webId)) {
          next.delete(webId);
        } else {
          next.add(webId);
        }
        return {
          includeOtherWebs: prev.includeOtherWebs,
          selectedInternalWebIds: next,
        };
      });
    },
    [setWebState],
  );

  const toggleOtherWebs = useCallback(() => {
    setWebState((prev) => ({
      ...prev,
      includeOtherWebs: !prev.includeOtherWebs,
    }));
  }, [setWebState]);

  const label = buildLabel({
    internalWebs: webItems,
    hasSharedWebs: webItems.length !== internalWebs.length,
    selectedInternalWebIds: webState.selectedInternalWebIds,
    includeOtherWebs: webState.includeOtherWebs,
  });

  const allInternalSelected =
    webState.selectedInternalWebIds.size === internalWebs.length &&
    internalWebs.every(({ webId }) =>
      webState.selectedInternalWebIds.has(webId),
    );

  const isActive = !allInternalSelected || webState.includeOtherWebs;

  return (
    <Box sx={{ display: "contents" }}>
      <FilterPill
        icon={HouseRegularIcon}
        prefix="Web is"
        value={label}
        active={isActive}
        popupState={popupState}
      />
      <Menu
        {...bindMenu(popupState)}
        anchorOrigin={{ vertical: 30, horizontal: "left" }}
        transformOrigin={{ vertical: "top", horizontal: "left" }}
      >
        {webItems.map(({ webId, name: itemLabel }) => (
          <MenuCheckboxItem
            key={webId}
            selected={webState.selectedInternalWebIds.has(webId)}
            onClick={() => toggleInternalWeb(webId)}
            sx={{ minWidth: 220 }}
          >
            <ListItemText primary={itemLabel} />
          </MenuCheckboxItem>
        ))}
        <Divider />
        <MenuCheckboxItem
          selected={webState.includeOtherWebs}
          onClick={toggleOtherWebs}
        >
          <ListItemText primary="Public in any web" />
        </MenuCheckboxItem>
      </Menu>
    </Box>
  );
};
