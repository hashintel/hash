/**
 * @layerRoot ui.visualizer
 * @role Draws a place's tokens, or the state of a whole net, through visualizer code: the lowered HIR interpreted into the elements Core allows
 *
 * `PlaceStateVisualization` is the entry for a place, and
 * `NetStateVisualization` in `net-state-visualization.tsx` the entry for a
 * net. The canvas loads each with one dynamic import, so the interpreter
 * stays out of the canvas chunk, and shows `VisualizerLoading` until it
 * arrives. The folder beside this file lowers the code through the language
 * client, interprets the result into React elements and gives the SVG a
 * camera. A visualizer whose root is `Visualizer.Scene` is read as a scene,
 * plain data, and drawn by the 3D renderer of `visualizer-scene`, which
 * loads with the first scene and keeps nothing of a scene between frames.
 *
 * A net's visualizer that names a plugin is that plugin's to read and to
 * draw. `plugin-visualization.tsx` has the plugin compile the code and
 * drives its picture on a canvas: one update per state of the run, with
 * what produced the state and whether to show it at once.
 *
 * This is where code a user wrote becomes DOM. The tags, attributes and
 * style properties it may produce are Core's (`VIEW_ELEMENT_TAGS`,
 * `VIEW_ELEMENT_ATTRIBUTES`, `VIEW_STYLE_PROPERTIES`, `isSafeViewValue`).
 * It is also the one place that fetches what a net names: the model files
 * of a scene, which `model-store.ts` loads only from the host of the editor
 * or from a host the person has allowed.
 * `render-visualizer-hir.test.tsx` checks that anything else is refused and
 * draws every example visualizer against recorded markup.
 * [Compiling user code](doc:core.hir/user-code) says how Core lowers a
 * visualizer and why nothing from it runs as JavaScript.
 */
import { Suspense, use, useDeferredValue } from "react";

import { css } from "@hashintel/ds-helpers/css";
import {
  buildVisualizerContext,
  mergeParameterValues,
} from "@hashintel/petrinaut-core";

import { SDCPNContext } from "../../react/document/sdcpn-context";
import { useDefaultParameterValues } from "../../react/document/use-default-parameter-values";
import { ExecutionFrameSourceContext } from "../../react/execution-frame/context";
import { SimulationContext } from "../../react/simulation/context";
import {
  renderVisualizerHir,
  type VisualizerSize,
} from "./place-state-visualization/render-visualizer-hir";
import { useVisualizerHir } from "./place-state-visualization/use-visualizer-hir";
import { VisualizerErrorBoundary } from "./place-state-visualization/visualizer-error-boundary";
import { maxCountedTokens, readPlaceTokens } from "./place-tokens";
import { VisualizerLoading } from "./visualizer-loading";

import type { Color, Place, TokenRecord } from "@hashintel/petrinaut-core";

const messageStyle = css({
  padding: "[12px]",
  textStyle: "xs",
  color: "[#666]",
});

const visualizerErrorStyle = css({
  padding: "[12px]",
  color: "[#d32f2f]",
  whiteSpace: "pre-wrap",
});

interface PlaceStateVisualizationProps {
  place: Place;
  placeType: Color | null;
  size: VisualizerSize;
}

/** The place's tokens for the frame being shown: see `readPlaceTokens`. */
const useCurrentTokens = (
  place: Place,
  placeType: Color | null,
): TokenRecord[] | null => {
  const { initialMarking } = use(SimulationContext);
  const { currentFrameReader, totalFrames } = use(ExecutionFrameSourceContext);
  return readPlaceTokens({
    place,
    placeType,
    stateId: place.id,
    frameReader: totalFrames > 0 ? currentFrameReader : null,
    initialMarking,
  });
};

/**
 * The picture itself: the visualizer lowered by the language worker and
 * interpreted here for the tokens on screen. No code from the net runs; a
 * visualizer that does not lower shows its first diagnostic instead.
 */
const VisualizerPicture: React.FC<{
  place: Place;
  placeType: Color | null;
  code: string;
  size: VisualizerSize;
}> = ({ place, placeType, code, size }) => {
  const { petriNetDefinition, extensions } = use(SDCPNContext);
  const { parameterValues } = use(SimulationContext);
  const defaultParameterValues = useDefaultParameterValues();
  const hir = useVisualizerHir(
    code,
    buildVisualizerContext(petriNetDefinition, place, extensions),
  );
  const tokens = useCurrentTokens(place, placeType);

  if (!hir.ok) {
    return (
      <div className={visualizerErrorStyle}>
        {hir.diagnostics[0]?.message ?? "This visualizer cannot be drawn."}
      </div>
    );
  }
  if (tokens === null) {
    return (
      <div className={visualizerErrorStyle}>
        {`This place holds more than ${maxCountedTokens.toLocaleString("en-US")} tokens, too many to draw.`}
      </div>
    );
  }
  return renderVisualizerHir(
    hir.view,
    { tokens },
    mergeParameterValues(parameterValues, defaultParameterValues),
    size,
  );
};

/**
 * Renders a place's custom visualizer using simulation frame data, falling back
 * to the initial marking when no simulation has run. A place with no type
 * draws too, from its token count.
 */
export const PlaceStateVisualization: React.FC<
  PlaceStateVisualizationProps
> = ({ place, placeType, size }) => {
  const code = useDeferredValue(place.visualizerCode);
  if (!code) {
    return <div className={messageStyle}>No visualizer code defined</div>;
  }

  return (
    <>
      <Suspense fallback={<VisualizerLoading />}>
        <VisualizerErrorBoundary resetKey={code}>
          <VisualizerPicture
            place={place}
            placeType={placeType}
            code={code}
            size={size}
          />
        </VisualizerErrorBoundary>
      </Suspense>
      {code !== place.visualizerCode && <VisualizerLoading />}
    </>
  );
};
