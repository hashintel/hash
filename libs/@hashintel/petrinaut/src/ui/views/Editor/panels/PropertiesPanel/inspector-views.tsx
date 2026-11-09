/**
 * Inspectors: a dock view per definition opened in one, pinned to that
 * definition while the selection moves on — so two transitions' code can sit
 * side by side, or a parameter stay open while the places that read it are
 * edited. An inspector is a dock view like any other: it tabs, splits and
 * floats, and it closes from its own header.
 */

import { use, type ComponentType } from "react";

import { Button } from "@hashintel/ds-components";

import { ActiveNetContext } from "../../../../../react/state/active-net-context";
import { EditorContext } from "../../../../../react/state/editor-context";
import { SDCPNContext } from "../../../../../react/state/sdcpn-context";
import {
  DifferentialEquationIcon,
  ParameterIcon,
  PlaceFilledIcon,
  TokenTypeIcon,
  TransitionFilledIcon,
} from "../../../../constants/entity-icons";
import { ItemProperties } from "./selected-item-properties";

import type { ActiveNetDefinition } from "../../../../../react/state/active-net-context";
import type { DockView } from "../../../../dock/dock-view";
import type { EditorDockContext } from "../../editor-dock/editor-dock-context";
import type { SelectionItem } from "@hashintel/petrinaut-core";

const INSPECTOR_VIEW_PREFIX = "inspector:";

/** The dock view id of the inspector pinned to an item. */
export const inspectorViewId = (itemId: string): string =>
  `${INSPECTOR_VIEW_PREFIX}${itemId}`;

const ITEM_ICONS: Partial<
  Record<SelectionItem["type"], ComponentType<{ size: number }>>
> = {
  place: PlaceFilledIcon,
  transition: TransitionFilledIcon,
  type: TokenTypeIcon,
  differentialEquation: DifferentialEquationIcon,
  parameter: ParameterIcon,
};

/** What the item is called in the net right now, or a kind word. */
const itemName = (net: ActiveNetDefinition, item: SelectionItem): string => {
  const named = (
    collection: readonly { id: string; name: string }[],
    fallback: string,
  ) => collection.find(({ id }) => id === item.id)?.name || fallback;
  switch (item.type) {
    case "place":
      return named(net.places, "Place");
    case "transition":
      return named(net.transitions, "Transition");
    case "type":
      return named(net.types, "Type");
    case "differentialEquation":
      return named(net.differentialEquations, "Equation");
    case "parameter":
      return named(net.parameters, "Parameter");
    case "componentInstance":
      return "Component";
    case "arc":
      return "Arc";
  }
};

const InspectorContent: React.FC<{ itemId: string }> = ({ itemId }) => {
  const { pinnedInspectors } = use(EditorContext);
  const { petriNetId } = use(SDCPNContext);
  const { activeSubnetId } = use(ActiveNetContext);
  const item = pinnedInspectors.find((pinned) => pinned.id === itemId);

  return item === undefined ? null : (
    <ItemProperties
      key={JSON.stringify([petriNetId, activeSubnetId])}
      target={{ kind: "single", item }}
    />
  );
};

const InspectorHeader: React.FC<{ itemId: string }> = ({ itemId }) => {
  const { pinnedInspectors, selectItem, closeInspector } = use(EditorContext);
  const item = pinnedInspectors.find((pinned) => pinned.id === itemId);

  return item === undefined ? null : (
    <>
      <Button
        size="xxs"
        variant="ghost"
        iconName="bullseye"
        aria-label="Select on the canvas"
        tooltip="Select on the canvas"
        onClick={() => selectItem(item)}
      />
      <Button
        size="xxs"
        variant="ghost"
        iconName="close"
        aria-label="Close inspector"
        tooltip="Close inspector"
        onClick={() => closeInspector(itemId)}
      />
    </>
  );
};

/*
 * The dock mounts a view's component with no props, so each inspector gets a
 * component of its own that knows its item. Made once per item and kept for
 * the session: a new function on every render would be a new component type
 * to React, remounting the code editors inside on each keystroke elsewhere.
 */
const contentComponents = new Map<string, ComponentType>();
const headerComponents = new Map<string, ComponentType>();

const componentFor = (
  cache: Map<string, ComponentType>,
  itemId: string,
  Render: ComponentType<{ itemId: string }>,
): ComponentType => {
  const existing = cache.get(itemId);
  if (existing) {
    return existing;
  }
  const Bound: ComponentType = () => <Render itemId={itemId} />;
  cache.set(itemId, Bound);
  return Bound;
};

/** One dock view per open inspector, titled after the item it shows. */
export const useInspectorDockViews = (): DockView<EditorDockContext>[] => {
  const { pinnedInspectors } = use(EditorContext);
  const { activeNet } = use(ActiveNetContext);

  return pinnedInspectors.map((item) => ({
    id: inspectorViewId(item.id),
    title: itemName(activeNet, item),
    tooltip: "An inspector pinned to this definition",
    icon: ITEM_ICONS[item.type],
    home: "right",
    component: componentFor(contentComponents, item.id, InspectorContent),
    headerAction: componentFor(headerComponents, item.id, InspectorHeader),
    bleed: true,
    floatingSize: { width: 380, height: 440 },
    // Opening an inspector is the moment to show it.
    revealWhenAvailable: true,
  }));
};
