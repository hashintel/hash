import {
  componentPortArcEndpoint,
  placeArcEndpoint,
} from "@hashintel/petrinaut-core";

import type { TransitionMetadata } from "../../flow-net-metadata.js";
import type {
  ArcEndpoint,
  ComponentPortArcEndpoint,
  InputArc,
  InputArcType,
  OutputArc,
  Place,
  PlaceArcEndpoint,
  PortDirection,
  Transition,
} from "@hashintel/petrinaut-core";

/**
 * An element as the compiler builds it. Its `id` is its key (see `flow-net-keys.ts`), as is every reference to it,
 * and `label` is what its id in the compiled net is made from (see `assignNetIds`).
 */
export type Labelled<Element> = Element & { label: string };

/** A transition as the compiler builds it, with the metadata the executor interprets it by. */
export type FlowTransition = Labelled<Transition> & {
  metadata: TransitionMetadata;
};

export const createPlace = ({
  id,
  label,
  description,
  colorId,
  portDirection,
}: {
  id: string;
  label: string;
  description: string;
  colorId: string;
  /** Makes the place a port of its subnet, which the subnet only consumes from (`in`) or only produces into (`out`). */
  portDirection?: Exclude<PortDirection, "inout">;
}): Labelled<Place> => ({
  id,
  label,
  description,
  colorId,
  dynamicsEnabled: false,
  ...(portDirection ? { isPort: true, portDirection } : {}),
  x: 0,
  y: 0,
});

/**
 * A transition with no simulation behaviour: the flow executor interprets it by the role in its metadata (see
 * `TransitionRole`). Its kernel is added later, as a placeholder (see `withKernel`).
 *
 * @todo guards, so that the net simulates too: correlating `run_id` / `item_path` across input tokens, and the
 *   iterator and accumulator conditions of `forEach` steps.
 */
export const createTransition = ({
  id,
  label,
  description,
  metadata,
  inputArcs,
  outputArcs,
}: {
  id: string;
  label: string;
  description: string;
  metadata: TransitionMetadata;
  inputArcs: InputArc[];
  outputArcs: OutputArc[];
}): FlowTransition => ({
  id,
  label,
  description,
  metadata,
  inputArcs,
  outputArcs,
  lambdaType: "predicate",
  lambdaCode: "",
  transitionKernelCode: "",
  x: 0,
  y: 0,
});

export const placeEndpoint = (placeId: string): PlaceArcEndpoint =>
  placeArcEndpoint(placeId);

export const portEndpoint = (
  componentInstanceId: string,
  portPlaceId: string,
): ComponentPortArcEndpoint =>
  componentPortArcEndpoint({ componentInstanceId, portPlaceId });

/** An arc into a transition. Unlike a Petrinaut `InputArc`, its `endpoint` is always set. */
export const inputArc = <Endpoint extends ArcEndpoint>(
  endpoint: Endpoint,
  type: InputArcType = "standard",
): InputArc & { endpoint: Endpoint } => ({ endpoint, weight: 1, type });

export const outputArc = (endpoint: ArcEndpoint): OutputArc => ({
  endpoint,
  weight: 1,
});
