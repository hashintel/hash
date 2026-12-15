import * as v from "valibot";

import { entityKindSchema, entityKindStages } from "@hashintel/brunch-agent";

import { captureHintMaxChars } from "../limits.ts";
import { leadingPart, shownPart } from "../text-parts.ts";
import {
  claimAnswerFocus,
  kindLevels,
  messageQuestions,
  processCues,
  spanReading,
  worthRecording,
} from "./question-sets/question-wording.ts";

import type { KnownThing, OpenClaim } from "../known-things.ts";
import type { PrecedingTurn } from "../preceding-turn.ts";
import type { HintSpan } from "../render-hint.ts";
import type { QuestionEntry } from "./split-requests.ts";
import type { ContentValue } from "@typesafe-ai/sdk";

/** Everything the questions are asked about. */
export interface JevInput {
  readonly userText: string;
  /** The spans, each with the known things code linked by exact name. */
  readonly spans: readonly HintSpan[];
  readonly precedingTurn: PrecedingTurn;
  /**
   * The Ledger's entities before this message, or `undefined` when they are
   * left out of the request; then no question is asked that reads them.
   */
  readonly entities: readonly KnownThing[] | undefined;
  readonly openClaims: readonly OpenClaim[];
}

/**
 * The probability each set keeps an answer at, and how many answers a span
 * shows at most. They hold for the pinned Jev model and the questions'
 * wording, and change with either.
 */
export const jevCutoffs = {
  message: 0.65,
  claims: 0.75,
  kinds: 0.8,
  cues: 0.75,
  newThing: 0.45,
  spanKinds: 0.5,
  spanCues: 0.5,
  entities: 0.7,
} as const;

export const jevSpanCaps = { spanKinds: 2, spanCues: 2 } as const;

type EntityKind = keyof typeof entityKindStages;

/** Each kind with its description from the Ledger schema and its stage. */
const kindDefinitions = entityKindSchema.pipe[0].options.map((option) => {
  const id: EntityKind = option.pipe[0].literal;
  return {
    id,
    description: v.getDescription(option) ?? id,
    stage: entityKindStages[id],
  };
});

const kindLabel = (kind: EntityKind): string =>
  `${kind} (${entityKindStages[kind]})`;

/** The probability of yes (a Noul) or involved (a Score) for a question. */
export type AnswerLookup = (name: string) => number;

/** A set asked once of the whole message; its lines go after the spans. */
interface MessageSet {
  readonly scope: "message";
  readonly ask: (input: JevInput) => QuestionEntry[];
  readonly read: (input: JevInput, answer: AnswerLookup) => string[];
}

/** A set asked of each span; what it keeps shows on that span. */
interface SpanSet {
  readonly scope: "span";
  readonly ask: (input: JevInput, span: HintSpan) => QuestionEntry[];
  readonly read: (
    input: JevInput,
    span: HintSpan,
    answer: AnswerLookup,
  ) => string[];
}

export type QuestionSet = MessageSet | SpanSet;

const spanRef = (span: HintSpan): string => `\`spans[${span.n - 1}]\``;

/** The items at or over `cutoff`, most likely first, at most `cap` of them. */
const kept = <Item>(
  items: readonly Item[],
  probability: (item: Item) => number,
  cutoff: number,
  cap = Infinity,
): Item[] =>
  items
    .map((item) => ({ item, p: probability(item) }))
    .filter(({ p }) => p >= cutoff)
    .toSorted((left, right) => right.p - left.p)
    .slice(0, cap)
    .map(({ item }) => item);

/** The entities a span does not already link by exact name. */
const unlinkedEntities = (
  entities: readonly KnownThing[] | undefined,
  span: HintSpan,
): readonly KnownThing[] => {
  if (entities === undefined) return [];
  const linked = new Set(span.names.map(({ id }) => id));
  return entities.filter(({ id }) => !linked.has(id));
};

/**
 * What Jev is asked, as data: removing an entry leaves its questions out of
 * the request and its pointers out of the hint.
 */
export const questionSets: Readonly<Record<string, QuestionSet>> = {
  message: {
    scope: "message",
    ask: () =>
      messageQuestions.map(({ id, question }) => [
        `message.msg.${id}`,
        question,
      ]),
    read: (_input, answer) =>
      kept(
        messageQuestions,
        ({ id }) => answer(`message.msg.${id}`),
        jevCutoffs.message,
      ).map(({ statement }) => statement),
  },
  claims: {
    scope: "message",
    ask: ({ openClaims }) =>
      openClaims.map(({ id }) => [
        `claims.msg.${id}`,
        {
          type: "noul",
          instructions: {
            question: `Does \`user_message\` answer or change the claim \`open_claims.${id}\`?`,
            focus: claimAnswerFocus,
          },
          criteria: {
            true: "The message answers, settles, confirms, rejects or corrects this claim",
            false: "The message leaves this claim as it was",
          },
        },
      ]),
    read: ({ openClaims }, answer) =>
      kept(
        openClaims,
        ({ id }) => answer(`claims.msg.${id}`),
        jevCutoffs.claims,
      ).map(
        ({ id, text }) =>
          `may answer ${id}: ${leadingPart(text, captureHintMaxChars)}`,
      ),
  },
  kinds: {
    scope: "message",
    ask: () =>
      kindDefinitions.map(({ id }) => [
        `kinds.msg.${id}`,
        {
          type: "noul",
          instructions: `Does \`user_message\` involve a thing of the kind \`kinds.${id}\`, named outright or implied?`,
          criteria: {
            true: "The message names or implies a thing of this kind",
            false: "The message does not involve a thing of this kind",
          },
        },
      ]),
    read: (_input, answer) => {
      const kinds = kept(
        kindDefinitions,
        ({ id }) => answer(`kinds.msg.${id}`),
        jevCutoffs.kinds,
      );
      return kinds.length === 0
        ? []
        : [
            `the message may involve: ${kinds.map(({ id }) => kindLabel(id)).join(", ")}`,
          ];
    },
  },
  cues: {
    scope: "message",
    ask: () =>
      processCues.map(({ id, question }) => [`cues.msg.${id}`, question]),
    read: (_input, answer) => {
      const cues = kept(
        processCues,
        ({ id }) => answer(`cues.msg.${id}`),
        jevCutoffs.cues,
      );
      return cues.length === 0
        ? []
        : [
            `the message may describe: ${cues.map(({ phrase }) => phrase).join(", ")}`,
          ];
    },
  },
  newThing: {
    scope: "span",
    ask: ({ entities }, span) =>
      entities === undefined
        ? []
        : [
            [
              `newThing.s${span.n}.new`,
              {
                type: "noul",
                instructions: `Does ${spanRef(span)} name or clearly imply something worth recording in a model of the operation (${worthRecording}) that is not among \`known_entities\`?`,
              },
            ],
          ],
    read: ({ entities }, span, answer) =>
      entities !== undefined &&
      answer(`newThing.s${span.n}.new`) >= jevCutoffs.newThing
        ? ["something not yet in the Ledger may be named here"]
        : [],
  },
  spanKinds: {
    scope: "span",
    ask: (_input, span) =>
      kindDefinitions.map(({ id }) => [
        `spanKinds.s${span.n}.${id}`,
        {
          type: "score",
          instructions: `Does ${spanRef(span)} involve a thing of the kind \`kinds.${id}\`?`,
          criteria: kindLevels,
        },
      ]),
    read: (_input, span, answer) => {
      const kinds = kept(
        kindDefinitions,
        ({ id }) => answer(`spanKinds.s${span.n}.${id}`),
        jevCutoffs.spanKinds,
        jevSpanCaps.spanKinds,
      );
      return kinds.length === 0
        ? []
        : [`may involve: ${kinds.map(({ id }) => kindLabel(id)).join(", ")}`];
    },
  },
  spanCues: {
    scope: "span",
    ask: (_input, span) =>
      processCues.map(({ id }) => [
        `spanCues.s${span.n}.${id}`,
        {
          type: "noul",
          instructions: `Answer \`cues.${id}\` about ${spanRef(span)} alone.`,
        },
      ]),
    read: (_input, span, answer) => {
      const cues = kept(
        processCues,
        ({ id }) => answer(`spanCues.s${span.n}.${id}`),
        jevCutoffs.spanCues,
        jevSpanCaps.spanCues,
      );
      return cues.length === 0
        ? []
        : [`may describe: ${cues.map(({ phrase }) => phrase).join(", ")}`];
    },
  },
  entities: {
    scope: "span",
    ask: ({ entities }, span) =>
      unlinkedEntities(entities, span).map(({ id }) => [
        `entities.s${span.n}.${id}`,
        {
          type: "noul",
          instructions: `Does ${spanRef(span)} refer to \`known_entities.${id}\`?`,
        },
      ]),
    read: ({ entities }, span, answer) => {
      const referred = kept(
        unlinkedEntities(entities, span),
        ({ id }) => answer(`entities.s${span.n}.${id}`),
        jevCutoffs.entities,
      );
      return referred.length === 0
        ? []
        : [
            `possibly ${referred.map(({ id, name }) => `${id} ${shownPart(name)}`).join(", ")}`,
          ];
    },
  },
};

/**
 * Jev's state: everything the questions point into, held once. Each entity
 * name and claim is cut to {@link captureHintMaxChars}.
 */
export const jevState = (
  input: JevInput,
): { readonly [key: string]: ContentValue } => ({
  previous_user_message: input.precedingTurn.previousUserMessage,
  assistant_message: input.precedingTurn.assistantMessage,
  user_message: input.userText,
  spans: input.spans.map(({ text }) => text),
  kinds: Object.fromEntries(
    kindDefinitions.map(({ id, description }) => [id, description]),
  ),
  cues: Object.fromEntries(
    processCues.map(({ id, question }) => [id, question.instructions]),
  ),
  known_entities: Object.fromEntries(
    (input.entities ?? []).map(({ id, name, kind }) => [
      id,
      `${leadingPart(name, captureHintMaxChars)} (${kind})`,
    ]),
  ),
  open_claims: Object.fromEntries(
    input.openClaims.map(({ id, text, status }) => [
      id,
      `${leadingPart(text, captureHintMaxChars)} (${status})`,
    ]),
  ),
  reading: spanReading,
});

/** What each set says about the message, and about each span by number. */
export interface JevPointers {
  readonly message: readonly string[];
  readonly spans: ReadonlyMap<number, readonly string[]>;
}

export const readPointers = (
  input: JevInput,
  answer: AnswerLookup,
): JevPointers => {
  const sets = Object.values(questionSets);
  return {
    message: sets.flatMap((set) =>
      set.scope === "message" ? set.read(input, answer) : [],
    ),
    spans: new Map(
      input.spans.map((span) => [
        span.n,
        sets.flatMap((set) =>
          set.scope === "span" ? set.read(input, span, answer) : [],
        ),
      ]),
    ),
  };
};
