import { Box, Checkbox, styled, Typography } from "@mui/material";
import { useCallback } from "react";

import { CheckRegularIcon } from "../../../shared/icons/check-regular-icon";
import { Button } from "../../../shared/ui";

import type { EntityId } from "@blockprotocol/type-system";
import type { HashEntity } from "@local/hash-graph-sdk/entity";
import type {
  Dispatch,
  FunctionComponent,
  ReactNode,
  SetStateAction,
} from "react";

const SelectAdditionalButton = styled(Button)(({ theme }) => ({
  padding: 0,
  minHeight: "unset",
  fontSize: 12,
  textTransform: "uppercase",
  color: theme.palette.blue[70],
  border: "none",
  lineHeight: 0,
  "&:hover": {
    background: "transparent",
    border: "none",
    color: theme.palette.blue[90],
  },
}));

export const DraftEntitiesContextBar: FunctionComponent<{
  isDefaultFilterState: boolean;
  selectedDraftEntityIds: EntityId[];
  setSelectedDraftEntityIds: Dispatch<SetStateAction<EntityId[]>>;
  draftEntities?: HashEntity[];
  displayedDraftEntities?: HashEntity[];
  matchingDraftEntities?: HashEntity[];
  /** What can be done to the selected drafts, shown beside how many are selected. */
  bulkActions: ReactNode;
}> = ({
  isDefaultFilterState,
  draftEntities,
  displayedDraftEntities,
  matchingDraftEntities,
  selectedDraftEntityIds,
  setSelectedDraftEntityIds,
  bulkActions,
}) => {
  const hasSelectedAllDisplayedDraftEntities =
    !!displayedDraftEntities &&
    displayedDraftEntities.filter((displayedEntity) =>
      selectedDraftEntityIds.includes(
        displayedEntity.metadata.recordId.entityId,
      ),
    ).length === displayedDraftEntities.length;

  const hasSelectedAllMatchingDraftEntities =
    !!matchingDraftEntities &&
    matchingDraftEntities.filter((matchingEntity) =>
      selectedDraftEntityIds.includes(
        matchingEntity.metadata.recordId.entityId,
      ),
    ).length === matchingDraftEntities.length;

  const hasPartiallySelectedDisplayedDraftEntities =
    selectedDraftEntityIds.length > 0 &&
    !!displayedDraftEntities &&
    selectedDraftEntityIds.length < displayedDraftEntities.length;

  const hasPartiallySelectedMatchingDraftEntities =
    selectedDraftEntityIds.length > 0 &&
    !!matchingDraftEntities &&
    selectedDraftEntityIds.length !== matchingDraftEntities.length;

  const isFiltered =
    !!draftEntities &&
    !!matchingDraftEntities &&
    draftEntities.length !== matchingDraftEntities.length;

  const handleCheckboxClick = useCallback(() => {
    if (hasSelectedAllDisplayedDraftEntities) {
      setSelectedDraftEntityIds([]);
    } else {
      if (!displayedDraftEntities) {
        return;
      }
      setSelectedDraftEntityIds(
        displayedDraftEntities.map(
          ({ metadata }) => metadata.recordId.entityId,
        ),
      );
    }
  }, [
    hasSelectedAllDisplayedDraftEntities,
    displayedDraftEntities,
    setSelectedDraftEntityIds,
  ]);

  const handleSelectAllDisplayedDraftEntitiesClick = useCallback(() => {
    if (!displayedDraftEntities) {
      return;
    }
    setSelectedDraftEntityIds(
      displayedDraftEntities.map(({ metadata }) => metadata.recordId.entityId),
    );
  }, [displayedDraftEntities, setSelectedDraftEntityIds]);

  const handleSelectAllMatchingDraftEntitiesClick = useCallback(() => {
    if (!matchingDraftEntities) {
      return;
    }
    setSelectedDraftEntityIds(
      matchingDraftEntities.map(({ metadata }) => metadata.recordId.entityId),
    );
  }, [matchingDraftEntities, setSelectedDraftEntityIds]);

  return (
    <Box display="flex" justifyContent="space-between" marginBottom={1.5}>
      <Box display="flex" alignItems="center" columnGap={1}>
        <Checkbox
          checked={
            hasSelectedAllDisplayedDraftEntities ||
            hasSelectedAllMatchingDraftEntities
          }
          indeterminate={
            hasPartiallySelectedDisplayedDraftEntities ||
            (!hasSelectedAllDisplayedDraftEntities &&
              hasPartiallySelectedMatchingDraftEntities)
          }
          onClick={handleCheckboxClick}
          sx={{
            svg: {
              width: 18,
              height: 18,
            },
          }}
        />
        <Typography
          sx={{
            display: "block",
            fontSize: 12,
            color: ({ palette }) => palette.common.black,
            fontWeight: 600,
            textTransform: "uppercase",
          }}
        >
          {selectedDraftEntityIds.length} items{" "}
          <Box
            component="span"
            sx={{
              color: ({ palette }) => palette.gray[70],
            }}
          >
            selected
            {hasSelectedAllDisplayedDraftEntities &&
            hasPartiallySelectedMatchingDraftEntities
              ? " (all on this page)"
              : ""}
          </Box>
        </Typography>
        {hasPartiallySelectedDisplayedDraftEntities ? (
          <SelectAdditionalButton
            variant="secondary_quiet"
            onClick={handleSelectAllDisplayedDraftEntitiesClick}
            endIcon={<CheckRegularIcon />}
          >
            Select all {displayedDraftEntities.length} on this page
          </SelectAdditionalButton>
        ) : hasPartiallySelectedMatchingDraftEntities ? (
          <SelectAdditionalButton
            variant="secondary_quiet"
            onClick={handleSelectAllMatchingDraftEntitiesClick}
            endIcon={<CheckRegularIcon />}
          >
            Select all {matchingDraftEntities.length}{" "}
            {isDefaultFilterState ? "items" : "matching current filters"}
          </SelectAdditionalButton>
        ) : null}
        <Box marginLeft={1}>{bulkActions}</Box>
      </Box>
      {/* The section's heading counts the drafts when all of them match. */}
      {isFiltered ? (
        <Typography
          sx={{
            fontSize: 12,
            color: ({ palette }) => palette.gray[70],
            fontWeight: 500,
          }}
        >
          {matchingDraftEntities.length} matching items
        </Typography>
      ) : null}
    </Box>
  );
};
