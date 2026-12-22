/**
 * Draws the state of a whole net through the code of one of the net's own
 * visualizers: the root net's, or a component's for one of its instances.
 * The counterpart of `PlaceStateVisualization`, which draws one place.
 */
import { Suspense, use, useDeferredValue, type ReactNode } from "react";

import { css } from "@hashintel/ds-helpers/css";
import {
  buildNetVisualizerContext,
  createUserKeyedRecord,
  deriveDefaultParameterValues,
  mergeParameterValues,
} from "@hashintel/petrinaut-core";

import { useSDCPNState } from "../../react/document/sdcpn-context";
import { useCompositionStateIndex } from "../../react/document/use-composition-state";
import { useDefaultParameterValues } from "../../react/document/use-default-parameter-values";
import { ExecutionFrameSourceContext } from "../../react/execution-frame/context";
import { SimulationContext } from "../../react/simulation/context";
import {
  renderVisualizerHir,
  type VisualizerSize,
} from "./place-state-visualization/render-visualizer-hir";
import { useVisualizerHir } from "./place-state-visualization/use-visualizer-hir";
import { VisualizerErrorBoundary } from "./place-state-visualization/visualizer-error-boundary";
import {
  countPlaceTokens,
  maxCountedTokens,
  readPlaceTokens,
} from "./place-tokens";
import { VisualizerLoading } from "./visualizer-loading";

import type { Component, SDCPN, ViewPlaces } from "@hashintel/petrinaut-core";

const visualizerErrorStyle = css({
  padding: "[12px]",
  color: "[#d32f2f]",
  textStyle: "xs",
  whiteSpace: "pre-wrap",
});

/** The root net, or a component: what a net's visualizer can belong to. */
type VisualizedNet = SDCPN | Component;

interface NetStateVisualizationProps {
  /**
   * The net to draw, as the simulator is given it: the root net, or the
   * component an instance runs.
   */
  net: VisualizedNet;
  /** The code of the visualizer to draw, one of the net's own. */
  code: string;
  /**
   * The component instances that lead from the root net to the state drawn:
   * empty for the root net. `null` draws the net holding no token, as a
   * component nothing instantiates does.
   */
  path: readonly string[] | null;
  size: VisualizerSize;
}

/**
 * The places of `net` for the frame being shown, by name, each with its
 * count and its tokens: what a net's visualizer reads as `places`. A later
 * place of the same name wins, as it does where the code is checked. `null`
 * when the places together hold more tokens than a picture is drawn from.
 */
const useNetPlaces = (
  net: VisualizedNet,
  path: readonly string[] | null,
): ViewPlaces | null => {
  const extensions = useSDCPNState((document) => document.extensions);
  const { initialMarking } = use(SimulationContext);
  const { currentFrameReader, totalFrames } = use(ExecutionFrameSourceContext);
  const stateIndex = useCompositionStateIndex();
  const frameReader = totalFrames > 0 ? currentFrameReader : null;

  const places = createUserKeyedRecord<ViewPlaces[string]>();
  if (path === null) {
    for (const place of net.places) {
      places[place.name] = { count: 0, tokens: [] };
    }
    return places;
  }

  // A frame holds the state of a fused place under the place its fusion
  // leaves. The marking is still keyed by the places it was given for.
  const marking = frameReader
    ? initialMarking
    : stateIndex.flatInitialMarking(initialMarking);
  const sources = net.places.map((place) => ({
    place,
    placeType:
      extensions.colors && place.colorId
        ? (net.types.find((type) => type.id === place.colorId) ?? null)
        : null,
    stateId: stateIndex.flatPlaceId(path, place.id),
    frameReader,
    initialMarking: marking,
  }));
  let tokenCount = 0;
  for (const source of sources) {
    tokenCount += countPlaceTokens(source);
  }
  if (tokenCount > maxCountedTokens) {
    return null;
  }
  for (const source of sources) {
    const tokens = readPlaceTokens(source);
    places[source.place.name] = { count: tokens.length, tokens };
  }
  return places;
};

/**
 * The parameter values the net's code reads. The root net reads the run's.
 * A component reads those of the instance drawn, and its own defaults where
 * no instance is.
 */
const useNetParameterValues = (
  net: VisualizedNet,
  path: readonly string[] | null,
): Readonly<Record<string, number | boolean>> => {
  const extensions = useSDCPNState((document) => document.extensions);
  const { parameterValues } = use(SimulationContext);
  const rootDefaults = useDefaultParameterValues();
  const stateIndex = useCompositionStateIndex();

  if (path?.length === 0) {
    return mergeParameterValues(parameterValues, rootDefaults);
  }
  const instanceValues =
    path === null ? null : stateIndex.instanceParameterValues(path);
  if (instanceValues) {
    return instanceValues;
  }
  return extensions.parameters
    ? deriveDefaultParameterValues(net.parameters)
    : {};
};

/** Says in place of the picture why there is none. */
const PictureProblem: React.FC<{ message: string }> = ({ message }) => (
  <div className={visualizerErrorStyle}>{message}</div>
);

/**
 * One frame of the picture, or what its code failed on. The failure is of
 * the state shown, as reading the first token of an empty place is, so it is
 * caught here and the next state draws again. The error boundary around the
 * picture keeps a failure until the code changes.
 */
const drawFrame = (
  ...frame: Parameters<typeof renderVisualizerHir>
): ReactNode => {
  try {
    return renderVisualizerHir(...frame);
  } catch (error) {
    return (
      <PictureProblem
        message={error instanceof Error ? error.message : String(error)}
      />
    );
  }
};

/**
 * The picture itself: the visualizer lowered by the language worker and
 * interpreted here for the state on screen. No code from the net runs; a
 * visualizer that does not lower shows its first diagnostic instead.
 */
const NetVisualizerPicture: React.FC<NetStateVisualizationProps> = ({
  net,
  path,
  code,
  size,
}) => {
  const extensions = useSDCPNState((document) => document.extensions);
  const hir = useVisualizerHir(
    code,
    buildNetVisualizerContext(net, extensions),
  );
  const places = useNetPlaces(net, path);
  const parameters = useNetParameterValues(net, path);

  if (!hir.ok) {
    return (
      <PictureProblem
        message={
          hir.diagnostics[0]?.message ?? "This visualizer cannot be drawn."
        }
      />
    );
  }
  if (places === null) {
    return (
      <PictureProblem
        message={`The places of this net hold more than ${maxCountedTokens.toLocaleString("en-US")} tokens together, too many to draw.`}
      />
    );
  }
  return drawFrame(hir.view, { places }, parameters, size);
};

/**
 * Renders one of a net's visualizers from simulation frame data, falling
 * back to the initial marking when no simulation has run. Draws nothing for
 * empty code.
 *
 * The code, the net and the path are deferred together. An edit to any of
 * them can need the code lowered again, and until that is done the picture
 * stays the one of before the edit, all of it.
 */
export const NetStateVisualization: React.FC<NetStateVisualizationProps> = ({
  net: latestNet,
  code: latestCode,
  path: latestPath,
  size,
}) => {
  const net = useDeferredValue(latestNet);
  const path = useDeferredValue(latestPath);
  const code = useDeferredValue(latestCode);
  if (!code) {
    return null;
  }

  return (
    <>
      <Suspense fallback={<VisualizerLoading />}>
        <VisualizerErrorBoundary resetKey={code}>
          <NetVisualizerPicture net={net} path={path} code={code} size={size} />
        </VisualizerErrorBoundary>
      </Suspense>
      {code !== latestCode ? <VisualizerLoading /> : null}
    </>
  );
};
