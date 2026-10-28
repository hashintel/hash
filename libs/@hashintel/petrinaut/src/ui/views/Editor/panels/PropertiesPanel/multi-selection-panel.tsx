import { createContext, use } from "react";

import { Button, Icon } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

const MultipleIcon = () => <Icon name="layer" />;

import { EditorContext } from "../../../../../react/state/editor-context";
import { useIsReadOnly } from "../../../../../react/state/use-is-read-only";
import { VerticalSubViewsContainer } from "../../../../components/sub-view/vertical/vertical-sub-views-container";
import { UI_MESSAGES } from "../../../../constants/ui-messages";

import type { PetrinautMutations } from "../../../../../react";
import type { SubView } from "../../../../components/sub-view/types";
import type { SelectionItem } from "@hashintel/petrinaut-core";

const containerStyle = css({
  display: "flex",
  flexDirection: "column",
  height: "[100%]",
  minHeight: "[0]",
});

const summaryStyle = css({
  fontSize: "sm",
  color: "neutral.s110",
  lineHeight: "[1.5]",
});

interface MultiSelectionData {
  items: SelectionItem[];
  deleteItemsByIds: PetrinautMutations["deleteItemsByIds"];
}

const MultiSelectionContext = createContext<MultiSelectionData | null>(null);

function useMultiSelectionContext() {
  const ctx = use(MultiSelectionContext);
  if (!ctx) {
    throw new Error(
      "useMultiSelectionContext must be used within MultiSelectionPanel",
    );
  }
  return ctx;
}

const TYPE_LABELS: Record<string, string> = {
  place: "place",
  transition: "transition",
  arc: "arc",
  componentInstance: "component instance",
  type: "type",
  differentialEquation: "differential equation",
  parameter: "parameter",
  scenario: "scenario",
  metric: "metric",
  net: "net",
};

const MultiSelectionContent: React.FC = () => {
  const { items } = useMultiSelectionContext();

  // Group items by type
  const counts = new Map<string, number>();
  for (const item of items) {
    counts.set(item.type, (counts.get(item.type) ?? 0) + 1);
  }

  const summary = Array.from(counts.entries())
    .map(([type, count]) => {
      const label = TYPE_LABELS[type] ?? type;
      return `${count} ${label}${count > 1 ? "s" : ""}`;
    })
    .join(", ");

  return <div className={summaryStyle}>{summary}</div>;
};

const DeleteSelectionAction: React.FC = () => {
  const { items, deleteItemsByIds } = useMultiSelectionContext();
  const { clearSelection } = use(EditorContext);
  const isReadOnly = useIsReadOnly();

  return (
    <Button
      aria-label="Delete selected"
      size="xs"
      variant="ghost"
      tone="error"
      iconName="trash"
      disabled={isReadOnly}
      onClick={() => {
        const netItems = items.filter(
          (item) =>
            item.type !== "scenario" &&
            item.type !== "metric" &&
            item.type !== "net",
        );
        if (netItems.length > 0) {
          deleteItemsByIds({ items: netItems });
        }
        clearSelection();
      }}
      tooltip={isReadOnly ? UI_MESSAGES.READ_ONLY_MODE : "Delete selected"}
    />
  );
};

const multiSelectionMainSubView: SubView = {
  id: "multi-selection-main",
  title: "Multiple Selection",
  icon: MultipleIcon,
  main: true,
  component: MultiSelectionContent,
  renderHeaderAction: () => <DeleteSelectionAction />,
  headerActionMutates: true,
  alwaysShowHeaderAction: true,
};

const subViews: SubView[] = [multiSelectionMainSubView];

interface MultiSelectionPanelProps {
  items: SelectionItem[];
  deleteItemsByIds: PetrinautMutations["deleteItemsByIds"];
}

export const MultiSelectionPanel: React.FC<MultiSelectionPanelProps> = ({
  items,
  deleteItemsByIds,
}) => {
  return (
    <div className={containerStyle}>
      <MultiSelectionContext value={{ items, deleteItemsByIds }}>
        <VerticalSubViewsContainer
          name="multi-selection"
          subViews={subViews}
          layout="flow"
        />
      </MultiSelectionContext>
    </div>
  );
};
