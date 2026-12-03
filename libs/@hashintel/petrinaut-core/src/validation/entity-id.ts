/**
 * The id of an entity of a net: readable, written in the case of its kind,
 * and the one name structure and code both refer to it by.
 *
 * What is drawn or defined is PascalCase, and what is read as a value is
 * snake_case, so the case of an id says which it is. Code reads a place as
 * `input.<id>`, and a parameter and a token attribute as `parameters.<id>`
 * and `token.<id>`.
 */
import { z } from "zod";

import { isDangerousRecordKey } from "./record-keys";

/** The most characters an id holds. */
export const ENTITY_ID_MAX_LENGTH = 32;

export const entityIdKinds = [
  "place",
  "transition",
  "componentInstance",
  "fusion",
  "type",
  "differentialEquation",
  "component",
  "parameter",
  "metric",
  "constraint",
  "scenario",
  "typeElement",
  "scenarioParameter",
] as const;

export type EntityIdKind = (typeof entityIdKinds)[number];

export type EntityIdCase = "pascal" | "snake";

/** The case each kind writes its ids in. */
export const entityIdCases: Record<EntityIdKind, EntityIdCase> = {
  place: "pascal",
  transition: "pascal",
  componentInstance: "pascal",
  fusion: "pascal",
  type: "pascal",
  differentialEquation: "pascal",
  component: "pascal",
  parameter: "snake",
  metric: "snake",
  constraint: "snake",
  scenario: "snake",
  typeElement: "snake",
  scenarioParameter: "snake",
};

/** What a kind is called in a message, and the id a new one starts from. */
const kindWords: Record<EntityIdKind, { label: string; stem: string }> = {
  place: { label: "place", stem: "Place" },
  transition: { label: "transition", stem: "Transition" },
  componentInstance: { label: "component instance", stem: "Instance" },
  fusion: { label: "fusion", stem: "Fusion" },
  type: { label: "token type", stem: "Type" },
  differentialEquation: { label: "differential equation", stem: "Equation" },
  component: { label: "component", stem: "Component" },
  parameter: { label: "parameter", stem: "parameter" },
  metric: { label: "metric", stem: "metric" },
  constraint: { label: "constraint", stem: "constraint" },
  scenario: { label: "scenario", stem: "scenario" },
  typeElement: { label: "dimension", stem: "dimension" },
  scenarioParameter: { label: "scenario parameter", stem: "parameter" },
};

const patterns: Record<EntityIdCase, RegExp> = {
  /** `Queue`, `Stage1`, `SIRModel`. */
  pascal: /^[A-Z][A-Za-z0-9]*$/,
  /** `arrival_rate`, `dt`, `max_retries_2`. */
  snake: /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/,
};

const caseHints: Record<EntityIdCase, string> = {
  pascal:
    "PascalCase: a capital letter, then letters and digits, as in ServeCustomer or Stage1",
  snake:
    "snake_case: a lowercase letter, then lowercase letters and digits with single underscores between words, as in arrival_rate",
};

/**
 * The words an id cannot be, because code reads them as something else: the
 * words of a condition and of a named value, and `acc`, the result so far
 * inside a reduction. Every one is lowercase, so only a snake_case id can
 * meet them. The name of a function is not among them: a call is told apart
 * by its parenthesis.
 */
const reservedWords: ReadonlySet<string> = new Set([
  "and",
  "or",
  "not",
  "let",
  "in",
  "true",
  "false",
  "null",
  "acc",
]);

/** Whether `id` is a word no entity can take as its id. */
export const isReservedEntityId = (id: string): boolean =>
  reservedWords.has(id) || isDangerousRecordKey(id);

export type EntityIdValidation =
  | { valid: true; id: string }
  | { valid: false; error: string };

/**
 * Whether `id` is an id an entity of `kind` can take, and why not otherwise.
 * It says nothing of whether the id is free: that depends on the net.
 */
export const validateEntityId = (
  kind: EntityIdKind,
  id: string,
): EntityIdValidation => {
  const { label } = kindWords[kind];
  if (id.length === 0) {
    return { valid: false, error: `The ID of a ${label} cannot be empty.` };
  }
  if (id.length > ENTITY_ID_MAX_LENGTH) {
    return {
      valid: false,
      error: `The ID of a ${label} is ${ENTITY_ID_MAX_LENGTH} characters at most, and this one has ${id.length}.`,
    };
  }
  const idCase = entityIdCases[kind];
  if (!patterns[idCase].test(id)) {
    return {
      valid: false,
      error: `The ID of a ${label} is written in ${caseHints[idCase]}.`,
    };
  }
  if (isReservedEntityId(id)) {
    return {
      valid: false,
      error: `\`${id}\` is a word code reads as something else, so no ${label} can take it as its ID.`,
    };
  }
  return { valid: true, id };
};

/** Whether `id` is an id an entity of `kind` can take. */
export const isEntityId = (kind: EntityIdKind, id: string): boolean =>
  validateEntityId(kind, id).valid;

/**
 * The words of a text: runs of letters and digits, cut where a lowercase
 * letter or a digit meets a capital and where an acronym ends, so
 * `machineDamage` and `HTTPServer` are two words each.
 */
const wordsOf = (text: string): string[] =>
  text
    // Letters with a mark become the letter and the mark, and the mark goes.
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .replace(/([a-z0-9])([A-Z])/gu, "$1 $2")
    .replace(/([A-Z]+)([A-Z][a-z])/gu, "$1 $2")
    .split(/[^A-Za-z0-9]+/u)
    .filter((word) => word.length > 0);

/** `text` cut to the most an id holds, with no underscore left at its end. */
const cut = (text: string, length = ENTITY_ID_MAX_LENGTH): string =>
  text.slice(0, Math.max(length, 0)).replace(/_+$/u, "");

/**
 * Any text as an id of `kind`. A text that is already one stays as it is.
 * Otherwise its words are joined in the case of the kind, a text that starts
 * with a digit or holds no letter takes the word of its kind in front, and
 * the result is cut to the longest an id can be.
 *
 * The result has the form of an id. It can still be a reserved word or one
 * the net already has: `uniqueEntityId` settles both.
 */
export const formatEntityId = (kind: EntityIdKind, text: string): string => {
  const trimmed = text.trim();
  const idCase = entityIdCases[kind];
  if (
    trimmed.length <= ENTITY_ID_MAX_LENGTH &&
    patterns[idCase].test(trimmed)
  ) {
    return trimmed;
  }
  const words = wordsOf(trimmed);
  const { stem } = kindWords[kind];
  const startsWithLetter = /^[A-Za-z]/u.test(words[0] ?? "");
  if (idCase === "pascal") {
    const joined = words
      .map((word) => `${word.charAt(0).toUpperCase()}${word.slice(1)}`)
      .join("");
    return cut(startsWithLetter ? joined : `${stem}${joined}`);
  }
  const joined = words.map((word) => word.toLowerCase()).join("_");
  if (startsWithLetter) {
    return cut(joined);
  }
  return cut(joined === "" ? stem : `${stem}_${joined}`);
};

/**
 * `desired` where no entity has it, or `desired` with the first number that
 * makes it free: `Queue` gives `Queue2`, and `arrival_rate` gives
 * `arrival_rate_2`. A number already at the end is counted on from, so
 * `Queue2` gives `Queue3`. The words before the number are cut where the
 * whole would be too long.
 *
 * `desired` is formatted first, so any text can be given. A reserved word
 * counts as taken.
 */
export const uniqueEntityId = (
  kind: EntityIdKind,
  desired: string,
  taken: ReadonlySet<string>,
): string => {
  const formatted = formatEntityId(kind, desired);
  const isFree = (candidate: string) =>
    !taken.has(candidate) && !isReservedEntityId(candidate);
  if (isFree(formatted)) {
    return formatted;
  }
  const numbered = /^(.*?)(_?)(\d+)$/u.exec(formatted);
  const stem = numbered ? numbered[1]! : formatted;
  // A snake_case id sets its number apart, unless it already carries one
  // written straight after its last word, as `param1` does.
  const separator =
    entityIdCases[kind] === "snake" && (!numbered || numbered[2] === "_")
      ? "_"
      : "";
  for (let number = numbered ? Number(numbered[3]) + 1 : 2; ; number++) {
    const suffix = `${separator}${number}`;
    const candidate = `${cut(stem, ENTITY_ID_MAX_LENGTH - suffix.length)}${suffix}`;
    if (isFree(candidate)) {
      return candidate;
    }
  }
};

/** The id a new entity of `kind` starts with: `Place1`, `parameter_1`. */
export const newEntityId = (
  kind: EntityIdKind,
  taken: ReadonlySet<string>,
): string => {
  const { stem } = kindWords[kind];
  return uniqueEntityId(
    kind,
    entityIdCases[kind] === "snake" ? `${stem}_1` : `${stem}1`,
    taken,
  );
};

/**
 * The id of an entity of `kind`, as an action takes it: a text that is not
 * one is refused with the reason `validateEntityId` gives.
 */
export const entityIdSchema = (kind: EntityIdKind) =>
  z.string().superRefine((id, context) => {
    const result = validateEntityId(kind, id);
    if (!result.valid) {
      context.addIssue({ code: "custom", message: result.error });
    }
  });

/**
 * A reference to an entity by its id: an arc's place, a place's token type.
 * It is any text here. Whether it names an entity is for the checks of the
 * net to say.
 */
export const entityReferenceSchema = z.string().min(1);
