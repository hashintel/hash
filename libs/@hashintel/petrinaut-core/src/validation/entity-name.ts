/**
 * The name of an entity of a net: readable, written in the case of its kind,
 * and what code refers to the entity by. Structure refers to an entity by
 * its `id`, so a name can change without an arc changing.
 *
 * A parameter, a token attribute and a scenario parameter are snake_case, as
 * the variables code reads them as: `parameters.<name>`, `token.<name>` and
 * `scenario.<name>`. Every other kind is PascalCase, so the case of a name
 * says which of the two it is. Code reads a place as `input.<name>`.
 */
import { z } from "zod";

import { isDangerousRecordKey } from "./record-keys";

/** The most characters a name holds. */
export const ENTITY_NAME_MAX_LENGTH = 32;

export const entityNameKinds = [
  "place",
  "transition",
  "componentInstance",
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

export type EntityNameKind = (typeof entityNameKinds)[number];

export type EntityNameCase = "pascal" | "snake";

/** The case each kind writes its names in. */
export const entityNameCases: Record<EntityNameKind, EntityNameCase> = {
  place: "pascal",
  transition: "pascal",
  componentInstance: "pascal",
  type: "pascal",
  differentialEquation: "pascal",
  component: "pascal",
  parameter: "snake",
  metric: "pascal",
  constraint: "pascal",
  scenario: "pascal",
  typeElement: "snake",
  scenarioParameter: "snake",
};

/** What a kind is called in a message, and the name a new one starts from. */
const kindWords: Record<EntityNameKind, { label: string; stem: string }> = {
  place: { label: "place", stem: "Place" },
  transition: { label: "transition", stem: "Transition" },
  componentInstance: { label: "component instance", stem: "Instance" },
  type: { label: "token type", stem: "Type" },
  differentialEquation: { label: "differential equation", stem: "Equation" },
  component: { label: "component", stem: "Component" },
  parameter: { label: "parameter", stem: "parameter" },
  metric: { label: "metric", stem: "Metric" },
  constraint: { label: "constraint", stem: "Constraint" },
  scenario: { label: "scenario", stem: "Scenario" },
  typeElement: { label: "dimension", stem: "dimension" },
  scenarioParameter: { label: "scenario parameter", stem: "parameter" },
};

/** What a kind is called in a message: `place`, `token type`, `dimension`. */
export const entityNameKindLabel = (kind: EntityNameKind): string =>
  kindWords[kind].label;

const patterns: Record<EntityNameCase, RegExp> = {
  /** `Queue`, `Stage1`, `SIRModel`. */
  pascal: /^[A-Z][A-Za-z0-9]*$/,
  /** `arrival_rate`, `dt`, `max_retries_2`. */
  snake: /^[a-z][a-z0-9]*(?:_[a-z0-9]+)*$/,
};

const caseHints: Record<EntityNameCase, string> = {
  pascal:
    "PascalCase: a capital letter, then letters and digits, as in ServeCustomer or Stage1",
  snake:
    "snake_case: a lowercase letter, then lowercase letters and digits with single underscores between words, as in arrival_rate",
};

/**
 * The words a name cannot be, because code reads them as something else: the
 * words of a condition and of a named value, and `acc`, the result so far
 * inside a reduction. Every one is lowercase, so only a snake_case name can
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

/** Whether `name` is a word no entity can take as its name. */
export const isReservedEntityName = (name: string): boolean =>
  reservedWords.has(name) || isDangerousRecordKey(name);

export type EntityNameValidation =
  | { valid: true; name: string }
  | { valid: false; error: string };

/**
 * Whether `name` is a name an entity of `kind` can take, and why not
 * otherwise. Spaces around it are not part of it. It says nothing of whether
 * the name is free: that depends on the net.
 */
export const validateEntityName = (
  kind: EntityNameKind,
  input: string,
): EntityNameValidation => {
  const name = input.trim();
  const { label } = kindWords[kind];
  if (name.length === 0) {
    return { valid: false, error: `The name of a ${label} cannot be empty.` };
  }
  if (name.length > ENTITY_NAME_MAX_LENGTH) {
    return {
      valid: false,
      error: `The name of a ${label} is ${ENTITY_NAME_MAX_LENGTH} characters at most, and this one has ${name.length}.`,
    };
  }
  const nameCase = entityNameCases[kind];
  if (!patterns[nameCase].test(name)) {
    return {
      valid: false,
      error: `The name of a ${label} is written in ${caseHints[nameCase]}.`,
    };
  }
  if (isReservedEntityName(name)) {
    return {
      valid: false,
      error: `\`${name}\` is a word code reads as something else, so no ${label} can take it as its name.`,
    };
  }
  return { valid: true, name };
};

/** Whether `name` is a name an entity of `kind` can take, as it is written. */
export const isEntityName = (kind: EntityNameKind, name: string): boolean => {
  const result = validateEntityName(kind, name);
  return result.valid && result.name === name;
};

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
    // A capital before a capital and a small letter ends a run of capitals.
    // Looking ahead keeps the pass linear in the length of the text, which a
    // file can make as long as it likes.
    .replace(/([A-Z])(?=[A-Z][a-z])/gu, "$1 ")
    .split(/[^A-Za-z0-9]+/u)
    .filter((word) => word.length > 0);

/** `text` cut to the most a name holds, with no underscore left at its end. */
const cut = (text: string, length = ENTITY_NAME_MAX_LENGTH): string =>
  text.slice(0, Math.max(length, 0)).replace(/_+$/u, "");

/**
 * Any text as a name of `kind`. A text that is already one stays as it is.
 * Otherwise its words are joined in the case of the kind, a text that starts
 * with a digit or holds no letter takes the word of its kind in front, and
 * the result is cut to the longest a name can be.
 *
 * The result has the form of a name. It can still be a reserved word or one
 * the net already has: `uniqueEntityName` settles both.
 */
export const formatEntityName = (
  kind: EntityNameKind,
  text: string,
): string => {
  const trimmed = text.trim();
  const nameCase = entityNameCases[kind];
  if (
    trimmed.length <= ENTITY_NAME_MAX_LENGTH &&
    patterns[nameCase].test(trimmed)
  ) {
    return trimmed;
  }
  const words = wordsOf(trimmed);
  const { stem } = kindWords[kind];
  const startsWithLetter = /^[A-Za-z]/u.test(words[0] ?? "");
  if (nameCase === "pascal") {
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
 * Where a count goes on from, once numbers were found taken: by the words a
 * number is written after and that number, the next number worth trying.
 * It holds for as long as names are only added to what is taken.
 */
type NameCounts = Map<string, number>;

const numberedEntityName = (
  kind: EntityNameKind,
  desired: string,
  taken: ReadonlySet<string>,
  counts?: NameCounts,
): string => {
  const formatted = formatEntityName(kind, desired);
  const isFree = (candidate: string) =>
    !taken.has(candidate) && !isReservedEntityName(candidate);
  if (isFree(formatted)) {
    return formatted;
  }
  const snake = entityNameCases[kind] === "snake";
  const ending = /^(.*?)(_?)(\d+)$/u.exec(formatted);
  // A number too large to add one to is no number to count on from. It stays
  // among the words, and the count starts at two.
  const numbered =
    ending && Number.isSafeInteger(Number(ending[3]) + 1) ? ending : null;
  let stem = numbered ? numbered[1]! : formatted;
  // A snake_case name sets its number apart, unless it already carries one
  // written straight after its last word, as `param1` does.
  let separator = snake && (!numbered || numbered[2] === "_") ? "_" : "";
  let number = numbered ? Number(numbered[3]) + 1 : 2;

  /** The numbers passed on the way to `number`, each by its key in `counts`. */
  const passed: string[] = [];
  /** Notes that the count goes on from `number` after each number passed. */
  const notePassed = () => {
    for (const key of passed) {
      counts?.set(key, number);
    }
    passed.length = 0;
  };

  for (;;) {
    const suffix = `${separator}${number}`;
    const words = cut(stem, ENTITY_NAME_MAX_LENGTH - suffix.length);
    // No name holds a space, so the key reads one way only.
    const key = `${words}${separator} ${number}`;
    const next = counts?.get(key);
    if (next !== undefined) {
      passed.push(key);
      number = next;
    } else if (isFree(`${words}${suffix}`)) {
      notePassed();
      return `${words}${suffix}`;
    } else if (Number.isSafeInteger(number)) {
      passed.push(key);
      number += 1;
    } else {
      // Adding one to this number gives the same number back, so the count
      // cannot go on. It starts again at two, after the whole name as its
      // words.
      notePassed();
      stem = formatted;
      separator = snake ? "_" : "";
      number = 2;
    }
  }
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
export const uniqueEntityName = (
  kind: EntityNameKind,
  desired: string,
  taken: ReadonlySet<string>,
): string => numberedEntityName(kind, desired, taken);

/**
 * The name each of `entities` takes where they share one namespace, in their
 * order. An entity keeps a name that is a name of its kind and that no
 * entity before it has. Every other takes what `uniqueEntityName` gives its
 * name. Those that keep their name are settled first, so a numbered name
 * never takes the one another entity came with.
 *
 * `taken` holds the names the namespace already has, and gains each name
 * given.
 */
export const settleEntityNames = (
  entities: readonly { kind: EntityNameKind; name: string }[],
  taken: Set<string> = new Set(),
): string[] => {
  const settled = entities.map(({ kind, name }) => {
    if (!isEntityName(kind, name) || taken.has(name)) {
      return undefined;
    }
    taken.add(name);
    return name;
  });
  // One count for all of them, so a name many entities share is numbered
  // from where the last of them stopped.
  const counts: NameCounts = new Map();
  return settled.map((name, index) => {
    if (name !== undefined) {
      return name;
    }
    const { kind, name: desired } = entities[index]!;
    const unique = numberedEntityName(kind, desired, taken, counts);
    taken.add(unique);
    return unique;
  });
};

/** The name a new entity of `kind` starts with: `Place1`, `parameter_1`. */
export const newEntityName = (
  kind: EntityNameKind,
  taken: ReadonlySet<string>,
): string => {
  const { stem } = kindWords[kind];
  return uniqueEntityName(
    kind,
    entityNameCases[kind] === "snake" ? `${stem}_1` : `${stem}1`,
    taken,
  );
};

/**
 * The name of an entity of `kind`, as an action takes it, without the spaces
 * around it: a text that is not one is refused with the reason
 * `validateEntityName` gives.
 */
export const entityNameSchema = (kind: EntityNameKind) =>
  z
    .string()
    .trim()
    .superRefine((name, context) => {
      const result = validateEntityName(kind, name);
      if (!result.valid) {
        context.addIssue({ code: "custom", message: result.error });
      }
    });
