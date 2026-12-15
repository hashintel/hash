import type { ActionStepCheck } from "./types.js";

/** A condition on one of a person's attributes, compared as text, or on whether they have it at all. */
export type PersonAttributeCondition =
  | {
      kind: "attribute";
      attribute: string;
      operator: "equals" | "notEquals";
      value: string;
    }
  | {
      kind: "attribute";
      attribute: string;
      operator: "exists" | "notExists";
    };

/** A condition on whether a person is in a saved segment, by the segment's ID. */
export type PersonSegmentCondition = {
  kind: "segment";
  segmentId: number;
  operator: "inSegment" | "notInSegment";
};

export type PersonCondition = PersonAttributeCondition | PersonSegmentCondition;

/**
 * Who Find people looks for: the people who match all or any of the conditions of one group. A segment is optional, and
 * stands in for what the conditions can't express, such as event or page visit rules.
 */
export type PersonFilter = {
  match: "all" | "any";
  conditions: PersonCondition[];
};

export const minPeopleLimit = 1;

/** The most people one search returns. */
export const maxPeopleLimit = 1_000;

export const defaultPeopleLimit = 50;

/**
 * Checks how many people Find people returns. Run when the flow is defined for a constant limit, and by the step for a
 * limit from an earlier step.
 */
export const validatePeopleLimit = (limit: number): string | undefined =>
  Number.isInteger(limit) && limit >= minPeopleLimit && limit <= maxPeopleLimit
    ? undefined
    : `The limit must be a whole number from ${minPeopleLimit} to ${maxPeopleLimit.toLocaleString("en")}.`;

/** Checks a Find people step's constant `limit` when the flow is defined. */
export const checkFindPeopleStep: ActionStepCheck = ({ step, report }) => {
  const source = step.inputs.limit;

  /* A limit of another shape is reported as an incompatible connection. */
  if (
    source?.kind !== "constant" ||
    source.payload.kind !== "Number" ||
    typeof source.payload.value !== "number"
  ) {
    return;
  }

  const error = validatePeopleLimit(source.payload.value);

  if (error) {
    report("limit", error);
  }
};
