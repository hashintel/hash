import { use } from "react";

import { inlineEnumsOf } from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../../../../../../react/document/active-net-context";
import { useSDCPNState } from "../../../../../../react/document/sdcpn-context";
import { usePetrinautPresentation } from "../../../../../presentation/presentation-context";
import { VerticalSubViewsContainer } from "../../../../../sub-view/vertical-sub-views-container";
import { PlacePropertiesContext } from "./context";
import {
  placeDynamicsSubView,
  placeInitialStateSubView,
  placeMainSubView,
  placeVisualizerSubView,
} from "./sub-views";

import type { SubView } from "../../../../../sub-view/types";
import type { Color, Place } from "@hashintel/petrinaut-core";

interface PlacePropertiesProps {
  place: Place;
  types: Color[];
}

export const PlaceProperties: React.FC<PlacePropertiesProps> = ({
  place,
  types,
}) => {
  const presentation = usePetrinautPresentation();
  const extensions = useSDCPNState((document) => document.extensions);

  const {
    activeNet: { enums },
  } = use(ActiveNetContext);

  // The type as the token editors read it: each enum dimension with its values.
  const placeType =
    extensions.colors && place.colorId
      ? (inlineEnumsOf(types, enums).find((tp) => tp.id === place.colorId) ??
        null)
      : null;
  const baseSubViews: SubView[] = [
    {
      ...placeMainSubView,
      title: `${placeMainSubView.title} ${place.name}`,
    },
    ...(extensions.colors && extensions.dynamics ? [placeDynamicsSubView] : []),
    placeInitialStateSubView,
  ];
  const subViews =
    extensions.colors && presentation.showSourceCode
      ? [...baseSubViews, placeVisualizerSubView]
      : baseSubViews;

  return (
    <PlacePropertiesContext value={{ place, placeType, types }}>
      <VerticalSubViewsContainer
        key={place.id}
        name="place-properties"
        subViews={subViews}
      />
    </PlacePropertiesContext>
  );
};
