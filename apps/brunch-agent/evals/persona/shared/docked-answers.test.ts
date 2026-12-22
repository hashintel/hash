import { expect, test } from "vitest";

import { resolvePersonaIntent } from "./docked-answers.ts";

import type { PersonaQuestion } from "../rpc-protocol.ts";

const depth: PersonaQuestion = {
  kind: "choose",
  label: "Session depth",
  text: "How much depth?",
  options: [
    { label: "Quick", value: "Quick: only what is essential." },
    { label: "Standard", value: "Standard: the main decision." },
  ],
};
const decision: PersonaQuestion = {
  kind: "open",
  label: "Decision and success",
  text: "What to choose?",
};
const scope: PersonaQuestion = {
  kind: "open",
  label: "Shipment scope",
  text: "Which stretch?",
};
const opening = [decision, scope, depth];

test("a say with nothing docked is sent as typed, and its picks are unmatched", () => {
  expect(
    resolvePersonaIntent([], { kind: "say", message: "Hi.", pick: ["Quick"] }),
  ).toEqual({ submission: "Hi.", unanswered: [], unmatchedPicks: ["Quick"] });
});

test("a pick-only say with nothing docked has nothing to send", () => {
  expect(() =>
    resolvePersonaIntent([], { kind: "say", pick: ["Quick"] }),
  ).toThrow(/no questions on the message box to pick from/);
});

test("a say picks where a label matches, ignoring case, and types its message into the first other question", () => {
  expect(
    resolvePersonaIntent(opening, {
      kind: "say",
      message: "Detail on the lane.",
      pick: ["quick"],
    }),
  ).toEqual({
    submission: [
      { kind: "text", text: "Detail on the lane." },
      { kind: "skip" },
      { kind: "pick", option: 0, label: "Quick" },
    ],
    unanswered: ["Shipment scope"],
    unmatchedPicks: [],
  });
});

test("a message-only say types into the first docked question and skips the others", () => {
  expect(
    resolvePersonaIntent(opening, { kind: "say", message: "Choose the lane." }),
  ).toEqual({
    submission: [
      { kind: "text", text: "Choose the lane." },
      { kind: "skip" },
      { kind: "skip" },
    ],
    unanswered: ["Shipment scope", "Session depth"],
    unmatchedPicks: [],
  });
});

test("a question takes the first pick in pick order that names one of its options", () => {
  expect(
    resolvePersonaIntent([depth], {
      kind: "say",
      pick: ["Thorough", "standard", "Quick"],
    }),
  ).toEqual({
    submission: [{ kind: "pick", option: 1, label: "Standard" }],
    unanswered: [],
    unmatchedPicks: ["Thorough"],
  });
});

test("a say with one docked question clicks the option its pick names", () => {
  expect(
    resolvePersonaIntent([depth], { kind: "say", pick: ["Quick"] }).submission,
  ).toEqual([{ kind: "pick", option: 0, label: "Quick" }]);
});

test("a say with one docked question and no matching pick types its message", () => {
  expect(
    resolvePersonaIntent([depth], {
      kind: "say",
      message: "Somewhere between.",
      pick: ["Deep"],
    }),
  ).toEqual({
    submission: [{ kind: "text", text: "Somewhere between." }],
    unanswered: [],
    unmatchedPicks: ["Deep"],
  });
});

test("a message equal to an option label is typed, never clicked", () => {
  expect(
    resolvePersonaIntent([depth], { kind: "say", message: "Quick" }).submission,
  ).toEqual([{ kind: "text", text: "Quick" }]);
});

test("a say whose picks take every docked question has nowhere for its message", () => {
  expect(() =>
    resolvePersonaIntent([depth, { ...depth, label: "Second depth" }], {
      kind: "say",
      message: "Detail.",
      pick: ["Quick"],
    }),
  ).toThrow(/no question left for the message/);
});

test("a say with no question left keeps the docked labels out of its error", () => {
  const escapedLabel = "\u001b[2KScope";
  let thrown: unknown;
  try {
    resolvePersonaIntent([depth, { ...depth, label: escapedLabel }], {
      kind: "say",
      message: "Detail.",
      pick: ["Quick"],
    });
  } catch (error) {
    thrown = error;
  }
  const message = thrown instanceof Error ? thrown.message : "";
  expect(message).toMatch(/no question left for the message/);
  expect(message).not.toContain(escapedLabel);
  // eslint-disable-next-line no-control-regex -- The test looks for control characters.
  expect(message).not.toMatch(/[\u0000-\u001f\u007f-\u009f]/);
});

test("a say that answers no docked question is refused", () => {
  expect(() =>
    resolvePersonaIntent(opening, { kind: "say", pick: ["Deep"] }),
  ).toThrow(/answers none of Brunch's questions/);
});

test("an answer picks an option its argument names, types the others and skips blanks", () => {
  expect(
    resolvePersonaIntent(opening, {
      kind: "answer",
      answers: ["Choose the lane.", "", " standard "],
    }),
  ).toEqual({
    submission: [
      { kind: "text", text: "Choose the lane." },
      { kind: "skip" },
      { kind: "pick", option: 1, label: "Standard" },
    ],
    unanswered: ["Shipment scope"],
    unmatchedPicks: [],
  });
});

test("an answer must give one argument per docked question", () => {
  expect(() =>
    resolvePersonaIntent(opening, { kind: "answer", answers: ["One."] }),
  ).toThrow(/3 question\(s\) on the message box/);
  expect(() =>
    resolvePersonaIntent([], { kind: "answer", answers: ["One."] }),
  ).toThrow(/no questions on the message box; reply with `say`/);
});
