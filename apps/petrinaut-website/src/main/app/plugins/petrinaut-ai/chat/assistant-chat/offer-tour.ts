import {
  generateArcId,
  getArcEndpoint,
  getArcEndpointKey,
} from "@hashintel/petrinaut-core";

import { type AiToolOutput, toPetrinautAiToolOutput } from "./tool-summaries";

import type { ShowTourInput } from "../../tour/show-tour-tool";
import type { SDCPN } from "@hashintel/petrinaut-core";

type TourItem = ShowTourInput["steps"][number]["items"][number];

const collections = {
  place: "places",
  transition: "transitions",
  componentInstance: "componentInstances",
  parameter: "parameters",
  type: "types",
  differentialEquation: "differentialEquations",
  metric: "metrics",
  constraint: "constraints",
} as const satisfies Record<Exclude<TourItem["type"], "arc">, keyof SDCPN>;

const arcIdsOf = ({ transitions }: SDCPN): string[] =>
  transitions.flatMap(({ id, inputArcs, outputArcs }) => [
    ...inputArcs.map((arc) =>
      generateArcId({
        inputId: getArcEndpointKey(getArcEndpoint(arc)),
        outputId: id,
      }),
    ),
    ...outputArcs.map((arc) =>
      generateArcId({
        inputId: id,
        outputId: getArcEndpointKey(getArcEndpoint(arc)),
      }),
    ),
  ]);

const hasItem = (net: SDCPN, { type, id }: TourItem): boolean =>
  type === "arc"
    ? arcIdsOf(net).includes(id)
    : (net[collections[type]]?.some((object) => object.id === id) ?? false);

/** Answers a `showTour` call. A tour of objects the net does not have is refused, so the model can correct it. */
export const offerTour = (
  net: SDCPN,
  { title, steps }: ShowTourInput,
): AiToolOutput => {
  const unknown = steps
    .flatMap(({ items }) => items)
    .filter((item) => !hasItem(net, item));

  return unknown.length === 0
    ? toPetrinautAiToolOutput({ title: `Offered the tour "${title}"` })
    : {
        applied: false,
        reason: `The main net does not have: ${unknown
          .map(({ type, id }) => `${type} ${id}`)
          .join(", ")}.`,
      };
};
