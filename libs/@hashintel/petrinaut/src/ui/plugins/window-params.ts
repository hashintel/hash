/**
 * The parameters of a window's kind: their types, as a manifest names them,
 * and the check of the values a call gives. A call may come from a model as
 * JSON, so its types say nothing about it.
 */

import {
  metricViewOptions,
  type MetricViewSettings,
} from "../../react/state/metric-view-settings";

/** What a parameter holds, by the name a manifest gives its type. All of it is JSON. */
export type WindowParamTypes = {
  readonly string: string;
  readonly number: number;
  readonly boolean: boolean;
  readonly "string[]": readonly string[];
  /** The id of an experiment that is there. */
  readonly experiment: string;
};

/** A kind's parameters, by name and type. */
export type WindowParamSpecs = Readonly<Record<string, keyof WindowParamTypes>>;

export type UntypedParams = Readonly<Record<string, unknown>>;

const paramChecks: {
  readonly [Type in keyof WindowParamTypes]: {
    readonly accepts: (value: unknown) => boolean;
    /** What the value has to be, for the message about one that is not. */
    readonly wanted: string;
  };
} = {
  string: { accepts: (value) => typeof value === "string", wanted: "a string" },
  // `NaN` and the infinities are not JSON.
  number: { accepts: Number.isFinite, wanted: "a finite number" },
  boolean: {
    accepts: (value) => typeof value === "boolean",
    wanted: "a boolean",
  },
  "string[]": {
    accepts: (value) =>
      // Spread, since `every` skips the holes of a sparse array.
      Array.isArray(value) &&
      [...(value as unknown[])].every((item) => typeof item === "string"),
    wanted: "an array of strings",
  },
  experiment: {
    accepts: (value) => typeof value === "string",
    wanted: "the id of an experiment",
  },
};

/** The types a parameter may have, for a manifest typed loosely. */
export const windowParamTypes = Object.keys(paramChecks);

export const isUntypedParams = (value: unknown): value is UntypedParams =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** What is wrong with the parameters given for these specs, or `null`. */
export const paramsProblem = (
  specs: WindowParamSpecs,
  params: UntypedParams,
): string | null => {
  const unknown = Object.keys(params).find(
    (name) => !Object.hasOwn(specs, name),
  );
  if (unknown !== undefined) {
    return `The window has no parameter "${unknown}".`;
  }
  const wrong = Object.entries(specs).find(
    ([name, type]) => !paramChecks[type].accepts(params[name]),
  );

  return wrong === undefined
    ? null
    : `The window's parameter "${wrong[0]}" must be ${paramChecks[wrong[1]].wanted}.`;
};

/** What is wrong with the view given for a metric, or `null`. */
export const viewProblem = (view: unknown): string | null => {
  if (!isUntypedParams(view)) {
    return "The window's view must be an object.";
  }
  const options: Readonly<Record<string, readonly unknown[]>> =
    metricViewOptions satisfies Record<keyof MetricViewSettings, unknown>;
  const unknown = Object.keys(view).find(
    (setting) => !Object.hasOwn(options, setting),
  );
  if (unknown !== undefined) {
    return `The view has no setting "${unknown}".`;
  }
  const wrong = Object.entries(options).find(
    ([setting, values]) =>
      Object.hasOwn(view, setting) && !values.includes(view[setting]),
  );

  // It names the values to choose from and not the one given, which may be
  // one that has no text.
  return wrong === undefined
    ? null
    : `The view's "${wrong[0]}" must be one of ${wrong[1].map((value) => JSON.stringify(value)).join(", ")}.`;
};

/** The experiments these parameters name. */
export const experimentIdsIn = (
  specs: WindowParamSpecs,
  params: UntypedParams,
): readonly string[] =>
  Object.entries(specs).flatMap(([name, type]) =>
    type === "experiment" ? [params[name] as string] : [],
  );
