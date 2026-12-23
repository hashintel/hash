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
} as const satisfies Record<TourItem["type"], keyof SDCPN>;

/** Answers a `showTour` call. A tour of objects the net does not have is refused, so the model can correct it. */
export const offerTour = (
  net: SDCPN,
  { title, steps }: ShowTourInput,
): AiToolOutput => {
  const unknown = steps
    .flatMap(({ items }) => items)
    .filter(
      ({ type, id }) =>
        !net[collections[type]]?.some((object) => object.id === id),
    );

  return unknown.length === 0
    ? toPetrinautAiToolOutput({ title: `Offered the tour "${title}"` })
    : {
        applied: false,
        reason: `The main net does not have: ${unknown
          .map(({ type, id }) => `${type} ${id}`)
          .join(", ")}.`,
      };
};
