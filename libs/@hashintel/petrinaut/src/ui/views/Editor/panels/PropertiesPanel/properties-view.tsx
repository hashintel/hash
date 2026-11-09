import { use, useEffect, useEffectEvent, useRef } from "react";

import { Button } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import { ActiveNetContext } from "../../../../../react/state/active-net-context";
import { EditorContext } from "../../../../../react/state/editor-context";
import { SDCPNContext } from "../../../../../react/state/sdcpn-context";
import {
  usePanelTarget,
  usePropertiesTarget,
} from "../../../../../react/state/use-selection";
import { PinIcon } from "../../../../components/pin-icon";
import { useDock } from "../../../../dock/dock-context";
import { inspectorViewId } from "./inspector-views";
import { ItemProperties } from "./selected-item-properties";

const elsewhereStyle = css({
  display: "flex",
  flexDirection: "column",
  alignItems: "flex-start",
  gap: "2",
  padding: "4",
  fontSize: "sm",
  color: "neutral.fg.subtle",
});

/**
 * The properties of the pinned item, or of whatever is selected. Keyed by
 * net, so switching nets or subnets starts its sections afresh. A definition
 * open in an inspector of its own is edited there — its code models are
 * mounted once — so the panel points to the inspector instead.
 */
export const PropertiesView: React.FC = () => {
  const { petriNetId } = use(SDCPNContext);
  const { activeSubnetId } = use(ActiveNetContext);
  const { pinnedInspectors } = use(EditorContext);
  const dock = useDock();
  const target = usePropertiesTarget();

  if (
    target.kind === "single" &&
    pinnedInspectors.some((pinned) => pinned.id === target.item.id)
  ) {
    const viewId = inspectorViewId(target.item.id);
    return (
      <div className={elsewhereStyle}>
        <span>This definition is open in an inspector of its own.</span>
        <Button
          size="xs"
          variant="ghost"
          onClick={() => dock.actions.revealView(viewId)}
        >
          Show the inspector
        </Button>
      </div>
    );
  }

  return (
    <ItemProperties
      key={JSON.stringify([petriNetId, activeSubnetId])}
      target={target}
    />
  );
};

/**
 * Pins the panel to the item it shows, so it stays while other items are
 * selected, or opens that item in an inspector of its own and lets the panel
 * follow the selection again.
 */
export const PropertiesHeaderAction: React.FC = () => {
  const { pinnedPropertiesItem, setPinnedPropertiesItem, openInspector } =
    use(EditorContext);
  const selectionTarget = usePanelTarget();
  const pinned = pinnedPropertiesItem !== null;
  const shown =
    pinnedPropertiesItem ??
    (selectionTarget.kind === "single" ? selectionTarget.item : null);

  if (shown === null) {
    return null;
  }

  return (
    <>
      <Button
        size="xxs"
        variant="ghost"
        iconName="expand"
        aria-label="Open in a new inspector"
        tooltip="Open in a new inspector"
        onClick={() => {
          openInspector(shown);
          setPinnedPropertiesItem(null);
        }}
      />
      <Button
        size="xxs"
        variant={pinned ? "solid" : "ghost"}
        tone="neutral"
        aria-label={pinned ? "Unpin properties" : "Pin properties to this item"}
        aria-pressed={pinned}
        tooltip={
          pinned
            ? "Unpin: follow the selection again"
            : "Pin: keep this item while selecting others"
        }
        onClick={() => setPinnedPropertiesItem(pinned ? null : shown)}
      >
        <PinIcon />
      </Button>
    </>
  );
};

/**
 * A newly selected item brings forward the view that shows it: its own
 * inspector when it has one, else the Properties panel. Without this, a
 * selection made while an inspector tab is in front would change the panel
 * behind that tab and nothing visible.
 */
export const RevealPropertiesOnSelection: React.FC = () => {
  const { selection, pinnedInspectors, pinnedPropertiesItem } =
    use(EditorContext);
  const dock = useDock();

  const single = selection.size === 1 ? [...selection.values()][0]! : null;
  const viewId =
    single === null
      ? null
      : pinnedInspectors.some((pinned) => pinned.id === single.id)
        ? inspectorViewId(single.id)
        : pinnedPropertiesItem === null
          ? "properties"
          : null;
  const selectedId = single?.id ?? null;

  const reveal = useEffectEvent(() => {
    if (viewId !== null) {
      dock.actions.revealView(viewId);
    }
  });

  // The first run sees the selection the editor opened with, which the saved
  // layout already shows as the user left it.
  const selectionSeenRef = useRef(false);
  useEffect(() => {
    if (!selectionSeenRef.current) {
      selectionSeenRef.current = true;
      return;
    }
    if (selectedId !== null) {
      reveal();
    }
  }, [selectedId]);

  return null;
};
