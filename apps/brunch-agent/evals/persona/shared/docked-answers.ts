/**
 * Turns what a persona means to say into what the browser does with the
 * questions docked on the composer. The one place an option label is matched:
 * the browser driver carries out the result without matching anything again.
 */
import type { PersonaQuestion } from "../rpc-protocol.ts";

/** What one docked question gets, by position: answers[i] is question i. */
export type DockedAnswer =
  /** Click option `option` (its index in `question.options`), named `label`. */
  | { readonly kind: "pick"; readonly option: number; readonly label: string }
  /** Type `text` into the question. */
  | { readonly kind: "text"; readonly text: string }
  | { readonly kind: "skip" };

/** One typed message when nothing is docked, else one answer per docked question. */
export type PersonaSubmission = string | readonly DockedAnswer[];

/** What a persona sent, before it meets the docked questions. */
export type PersonaIntent =
  | {
      readonly kind: "say";
      readonly message?: string;
      readonly pick?: readonly string[];
    }
  /** One answer per docked question, in order; "" skips one. */
  | { readonly kind: "answer"; readonly answers: readonly string[] };

export type ResolvedSubmission = {
  readonly submission: PersonaSubmission;
  /** Labels of the docked questions left unanswered. */
  readonly unanswered: readonly string[];
  /** `pick` labels that named no option of any docked question. */
  readonly unmatchedPicks: readonly string[];
};

const normalize = (label: string) => label.trim().toLowerCase();

/** The index of the option `label` names, ignoring case and outer space; -1 for none. */
export const optionIndex = (question: PersonaQuestion, label: string): number =>
  question.options?.findIndex(
    (option) => normalize(option.label) === normalize(label),
  ) ?? -1;

const pickOf = (question: PersonaQuestion, option: number): DockedAnswer => ({
  kind: "pick",
  option,
  label: question.options?.[option]?.label ?? "",
});

const resolved = (
  docked: readonly PersonaQuestion[],
  answers: readonly DockedAnswer[],
  unmatchedPicks: readonly string[] = [],
): ResolvedSubmission => {
  if (answers.every((answer) => answer.kind === "skip"))
    throw new Error("This answers none of Brunch's questions");
  return {
    submission: answers,
    unanswered: docked.flatMap((question, index) =>
      answers[index]?.kind === "skip" ? [question.label] : [],
    ),
    unmatchedPicks,
  };
};

/**
 * A `say` answers whatever is docked: each question an option of which a
 * `pick` label names (the first in `pick` order) gets that option, the
 * message goes into the first question no pick took, and the rest are
 * skipped. With nothing docked, the message is sent as typed.
 */
const resolveSay = (
  docked: readonly PersonaQuestion[],
  intent: Extract<PersonaIntent, { kind: "say" }>,
): ResolvedSubmission => {
  const picks = intent.pick ?? [];
  const unmatchedPicks = picks.filter((label) =>
    docked.every((question) => optionIndex(question, label) === -1),
  );
  if (docked.length === 0) {
    if (intent.message === undefined)
      throw new Error(
        "Brunch has no questions on the message box to pick from; give a message",
      );
    return { submission: intent.message, unanswered: [], unmatchedPicks };
  }
  const answers: DockedAnswer[] = docked.map((question) => {
    const option = picks
      .map((label) => optionIndex(question, label))
      .find((index) => index !== -1);
    return option === undefined ? { kind: "skip" } : pickOf(question, option);
  });
  if (intent.message !== undefined) {
    const typedAt = answers.findIndex((answer) => answer.kind === "skip");
    if (typedAt === -1)
      throw new Error(
        `Every docked question took a pick, so there is no question left for the message (${docked.map(({ label }) => label).join(", ")})`,
      );
    answers[typedAt] = { kind: "text", text: intent.message };
  }
  return resolved(docked, answers, unmatchedPicks);
};

/** An `answer` gives each docked question its own: an option's label picks it. */
const resolveAnswer = (
  docked: readonly PersonaQuestion[],
  intent: Extract<PersonaIntent, { kind: "answer" }>,
): ResolvedSubmission => {
  if (docked.length === 0)
    throw new Error(
      "Brunch has no questions on the message box; reply with `say`.",
    );
  if (intent.answers.length !== docked.length)
    throw new Error(
      `Brunch has ${docked.length} question(s) on the message box; give exactly that many answers, "" to skip one.`,
    );
  return resolved(
    docked,
    docked.map((question, index): DockedAnswer => {
      const text = intent.answers[index]?.trim() ?? "";
      if (!text) return { kind: "skip" };
      const option = optionIndex(question, text);
      return option === -1 ? { kind: "text", text } : pickOf(question, option);
    }),
  );
};

/** Resolve an intent against what is docked now; throws when it cannot be sent. */
export const resolvePersonaIntent = (
  docked: readonly PersonaQuestion[],
  intent: PersonaIntent,
): ResolvedSubmission =>
  intent.kind === "say"
    ? resolveSay(docked, intent)
    : resolveAnswer(docked, intent);
