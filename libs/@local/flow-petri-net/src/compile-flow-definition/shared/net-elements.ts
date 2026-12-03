import {
  componentPortArcEndpoint,
  placeArcEndpoint,
} from "@hashintel/petrinaut-core";

import type { TransitionMetadata } from "../../flow-net-metadata.js";
import type {
  ArcEndpoint,
  InputArc,
  InputArcType,
  OutputArc,
  Place,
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
  isPort = false,
}: {
  id: string;
  label: string;
  description: string;
  colorId: string;
  isPort?: boolean;
}): Labelled<Place> => ({
  id,
  label,
  description,
  colorId,
  dynamicsEnabled: false,
  ...(isPort ? { isPort: true } : {}),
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

export const placeEndpoint = (placeId: string): ArcEndpoint =>
  placeArcEndpoint(placeId);

export const portEndpoint = (
  componentInstanceId: string,
  portPlaceId: string,
): ArcEndpoint =>
  componentPortArcEndpoint({ componentInstanceId, portPlaceId });

/** An arc into a transition. Unlike a Petrinaut `InputArc`, its `endpoint` is always set. */
export const inputArc = (
  endpoint: ArcEndpoint,
  type: InputArcType = "standard",
): InputArc & { endpoint: ArcEndpoint } => ({ endpoint, weight: 1, type });

export const outputArc = (endpoint: ArcEndpoint): OutputArc => ({
  endpoint,
  weight: 1,
});
