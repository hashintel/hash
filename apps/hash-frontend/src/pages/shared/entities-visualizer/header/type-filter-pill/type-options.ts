import { extractBaseUrl } from "@blockprotocol/type-system";

import { filterTitleFromUrl } from "../filter-title";

import type { AvailableType } from "../../shared/use-available-types";
import type { VersionedUrl } from "@blockprotocol/type-system";

export const getTypeOptions = (
  availableTypes: AvailableType[],
  selectedIds: Set<VersionedUrl> | null,
  hiddenIds?: ReadonlySet<VersionedUrl>,
) => {
  const visible = availableTypes.filter(
    ({ entityTypeId }) => !hiddenIds?.has(entityTypeId),
  );
  if (selectedIds === null) {
    return { options: visible, label: "any", allSelected: true };
  }

  const known = new Set(availableTypes.map(({ entityTypeId }) => entityTypeId));
  const missing = [...selectedIds]
    .filter((id) => !known.has(id) && !hiddenIds?.has(id))
    .map((entityTypeId) => ({
      entityTypeId,
      title: filterTitleFromUrl(extractBaseUrl(entityTypeId)),
      count: undefined,
    }));
  const options = [...missing, ...visible];
  const selected = options.filter(({ entityTypeId }) =>
    selectedIds.has(entityTypeId),
  );
  const allSelected =
    missing.length === 0 &&
    options.length > 0 &&
    selected.length === options.length;
  let label = "none";
  if (allSelected) {
    label = "any";
  } else if (selected.length === 1) {
    label = selected[0]!.title;
  } else if (selected.length > 1) {
    label = `${selected.length} of ${options.length}`;
  }
  return { options, label, allSelected };
};
