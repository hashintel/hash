import { TextInput } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import type { ReactNode } from "react";

const header = css({
  display: "flex",
  alignItems: "flex-start",
  flexWrap: "wrap",
  gap: "4",
});
const titles = css({
  display: "flex",
  flexDirection: "column",
  gap: "0.5",
  flex: "1",
});
const title = css({
  textStyle: "2xl",
  fontWeight: "semibold",
  color: "fg.heading",
});
const subtitle = css({ textStyle: "sm", color: "fg.muted" });
const actions = css({
  display: "flex",
  alignItems: "center",
  gap: "2",
  mt: "[3px]",
});
const searchInput = css({ width: "[240px]", minWidth: "0" });
export const ListPageHeader = ({
  name,
  description,
  hasItems,
  searchText,
  setSearchText,
  createButton,
}: {
  name: string;
  description: string;
  hasItems: boolean;
  searchText: string;
  setSearchText: (value: string) => void;
  createButton: ReactNode;
}) => {
  const searchLabel = `Search ${name.toLowerCase()}`;
  return (
    <div className={header}>
      <div className={titles}>
        <h1 className={title}>{name}</h1>
        <p className={subtitle}>{description}</p>
      </div>
      {hasItems && (
        <div className={actions}>
          <div className={searchInput}>
            <TextInput
              size="sm"
              value={searchText}
              onChange={setSearchText}
              placeholder={searchLabel}
              aria-label={searchLabel}
              prefix={{ iconName: "search", variant: "subtle" }}
              clearable
            />
          </div>
          {createButton}
        </div>
      )}
    </div>
  );
};
