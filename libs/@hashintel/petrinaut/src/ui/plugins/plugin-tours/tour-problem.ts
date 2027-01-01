import { isUntypedParams } from "../window-params";

import type { TourGesture } from "../../tour/tour-player";
import type { SelectionItem } from "@hashintel/petrinaut-core";

const itemTypes: Readonly<Record<SelectionItem["type"], true>> = {
  place: true,
  transition: true,
  arc: true,
  componentInstance: true,
  fusion: true,
  type: true,
  differentialEquation: true,
  parameter: true,
  metric: true,
  constraint: true,
  visualizer: true,
};

const gestures: Readonly<Record<TourGesture, true>> = {
  point: true,
  surround: true,
  trace: true,
};

const itemProblem = (item: unknown): string | null => {
  if (!isUntypedParams(item)) {
    return "must be an object";
  }
  if (typeof item.type !== "string" || !Object.hasOwn(itemTypes, item.type)) {
    return `must have a "type" that is one of ${Object.keys(itemTypes).join(", ")}`;
  }

  return typeof item.id === "string" ? null : 'must have a string "id"';
};

const stepProblem = (step: unknown): string | null => {
  if (!isUntypedParams(step)) {
    return "must be an object";
  }
  if (typeof step.text !== "string") {
    return 'must have a string "text"';
  }
  if (!Array.isArray(step.items)) {
    return 'must have an array of "items", empty for a step about the whole net';
  }
  if (
    step.gesture !== undefined &&
    (typeof step.gesture !== "string" || !Object.hasOwn(gestures, step.gesture))
  ) {
    return `must have a "gesture" that is one of ${Object.keys(gestures).join(", ")}, or none`;
  }
  for (const [index, item] of (step.items as unknown[]).entries()) {
    const problem = itemProblem(item);
    if (problem !== null) {
      return `has a wrong item: item ${index + 1} ${problem}`;
    }
  }

  return null;
};

/**
 * What is wrong with a tour in a way its type rules out, or `null`. A call may
 * come from a model as JSON, so its types say nothing about it.
 */
export const tourProblem = (tour: unknown): string | null => {
  if (!isUntypedParams(tour)) {
    return "The tour must be an object.";
  }
  if (typeof tour.title !== "string") {
    return 'The tour must have a string "title".';
  }
  if (!Array.isArray(tour.steps)) {
    return 'The tour must have an array of "steps".';
  }
  if (tour.startAt !== undefined && typeof tour.startAt !== "number") {
    return 'The tour\'s "startAt" must be a number.';
  }
  for (const [index, step] of (tour.steps as unknown[]).entries()) {
    const problem = stepProblem(step);
    if (problem !== null) {
      return `Step ${index + 1} of the tour ${problem}.`;
    }
  }

  return null;
};
