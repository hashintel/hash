/** Where a kind sits relative to a simulation run, in the order the map shows them. */
export const entityStages = [
  "framing",
  "scope",
  "input",
  "system",
  "output",
  "case",
] as const;

export type EntityStage = (typeof entityStages)[number];

interface EntityKindRecord {
  readonly stage: EntityStage;
  /** What an entity of this kind is, as a phrase without a full stop. */
  readonly means: string;
  /** How a USER might name one. */
  readonly examples: readonly string[];
  /** What to find out about one, each a short phrase that asks one thing. */
  readonly needs?: readonly string[];
  /** What the claims about one should say. */
  readonly recording?: string;
  /** What tells it apart from a neighbouring kind. */
  readonly distinctions?: string;
}

/**
 * The one description of each entity kind. Anything that explains a kind to a
 * model renders the parts it needs from here. The map lists the kinds of a
 * stage in this order.
 */
export const entityKinds = {
  purpose: {
    stage: "framing",
    means: "a question or goal the model exists to address",
    examples: ["can we meet winter demand without a second dryer?"],
  },
  appetite: {
    stage: "framing",
    means:
      "how much time or how many turns the USER will spend on this session",
    examples: ["about 20 minutes"],
    recording:
      "Claims describe the limit and the number of turns it is estimated to allow.",
    distinctions:
      "It bounds the conversation, not the model; a simulated time span is a horizon.",
  },
  horizon: {
    stage: "scope",
    means: "a simulated time span the model runs over",
    examples: ["the staffing horizon", "the investment horizon"],
    recording:
      'Claims describe its duration. A restriction the USER says holds "always" or "never", with no shorter period, holds throughout it.',
  },
  boundary: {
    stage: "scope",
    means:
      "an inclusion, exclusion or interface with something outside the model",
    examples: ["the supplier boundary"],
    needs: ["where the model stops", "where the USER's control stops"],
    recording: "Claims describe what crosses it.",
  },
  lever: {
    stage: "input",
    means:
      "a changeable or affectable factor which has consequences for our system",
    examples: ["number of shifts", "reorder point"],
    needs: [
      "what it can be set to, or which options there are",
      "who can change it",
      "what changing it costs or makes worse",
      "whether the USER wants its best value or a comparison of named options",
    ],
    recording:
      "When the USER wants its best value, claims link it to the objectives that value balances.",
    distinctions: "A bound on what it may be set to is a constraint.",
  },
  thing: {
    stage: "system",
    means:
      "what moves through the system and is counted, transformed or consumed",
    examples: ["orders", "blanks", "samples"],
    needs: [
      "how many there are",
      "how often they arrive",
      "for a group, which differences between its members change how they are handled",
    ],
    distinctions:
      "What a step holds and then frees is a resource; a value that changes over time is a variable.",
  },
  resource: {
    stage: "system",
    means:
      "something a step needs and holds while it runs, whose capacity can run out",
    examples: ["the dryer", "forklifts", "beds in ward 3"],
    needs: [
      "how many there are",
      "what else uses it",
      "who goes first when it is short",
    ],
    distinctions:
      "A location is one only when its capacity can run out. Its own capacity is a claim about it, not a constraint.",
  },
  variable: {
    stage: "system",
    means: "a quantitative value or dimension that is time-dependent",
    examples: ["the tank level", "the oven temperature"],
    needs: [
      "what raises and lowers it",
      "how fast it changes",
      "what happens at a certain level",
    ],
    distinctions:
      "How long a step takes is a claim about the activity; a reading of the variable is a signal.",
  },
  signal: {
    stage: "system",
    means:
      "information about the operation, or an instruction to it, that can be stale, lost or late",
    examples: ["the level reading", "the stop command"],
    needs: [
      "exactly what it covers and leaves out",
      "how wrong or late it can be",
      "what happens when it is missing",
    ],
    recording: "Claims describe how often it is sent.",
    distinctions:
      "The physical condition it reports or changes is a separate entity.",
  },
  activity: {
    stage: "system",
    means: "a step that takes time and turns inputs into outputs",
    examples: ["drying", "inspection"],
    needs: [
      "how long it takes",
      "how much that varies",
      "what must happen first",
      "who or what it ties up",
    ],
    distinctions:
      "What happens at a moment is an event; a route through several activities is a sequence.",
  },
  event: {
    stage: "system",
    means:
      "something that happens at a moment rather than taking time, often from outside",
    examples: ["a machine breaks down", "a delivery arrives"],
    needs: ["what sets it off", "how often it happens", "what follows"],
    distinctions: "One particular past occurrence is a case.",
  },
  sequence: {
    stage: "system",
    means:
      "a route things take through several activities from start to finish",
    examples: ["order to dispatch", "the rework loop"],
    distinctions: "A single step of it is an activity.",
  },
  rule: {
    stage: "system",
    means: "a policy that decides what happens next",
    examples: [
      "rush orders jump the queue",
      "reorder when stock falls below 20",
    ],
    needs: [
      "what it goes by",
      "what overrides it",
      "whether it comes from policy, law, safety or local habit",
      "whether it could be changed",
    ],
    distinctions:
      "A level at which the operation itself acts is a rule, not a constraint. One that seems arbitrary may be a lever in disguise: when the USER wants to compare versions of it, it is a lever.",
  },
  person: {
    stage: "system",
    means:
      "a person, team or organisation that performs steps or makes decisions",
    examples: ["the planner", "quality control"],
    needs: [
      "what they do or decide",
      "if they approve anything, when their approval is needed",
    ],
    distinctions: "When only how many are free matters, it is a resource.",
  },
  device: {
    stage: "system",
    means:
      "equipment that senses, controls or performs steps without a person deciding",
    examples: ["the level sensor", "the pump controller"],
    needs: [
      "which readings or settings it goes by",
      "what happens when it fails",
    ],
    distinctions:
      "When only how many are free matters, it is a resource; what it sends is a signal.",
  },
  metric: {
    stage: "output",
    means: "a quantity measured from a run that the answer is judged by",
    examples: ["waiting time", "weekly output", "neighbourhood noise"],
    needs: [
      "exactly what it counts and leaves out",
      "which levers affect it",
      "which objective or constraint applies to it",
    ],
    recording:
      "For an effect on something outside the model, claims describe who or what it affects.",
    distinctions:
      "It is only what is measured: a wish about it is an objective, a condition it must meet is a constraint.",
  },
  objective: {
    stage: "output",
    means:
      "a wish about a metric: which way to move it, or how to rank or trade off results",
    examples: ["minimise waiting time", "safety before cost"],
    needs: [
      "which metric it concerns and which way that should move",
      "how it ranks against the other objectives",
    ],
    distinctions:
      "A condition a result must meet to be acceptable, including 'reach X within Y', is a constraint.",
  },
  constraint: {
    stage: "output",
    means:
      "a condition a result must meet to be acceptable, or a bound on what may be set or spent",
    examples: [
      "the maximum acceptable patient wait",
      "the 54-hour delivery window",
      "the overtime budget",
    ],
    needs: [
      "what it bounds, and the value",
      "where it comes from",
      "when it has to hold",
    ],
    recording:
      "Claims give the timing in the USER's units: throughout the run, within a window of a named event ('below 9.5 MW within 5 minutes of each utility loss'), or until something happens, and whether that must happen. While the USER has not said when, an open claim says so; a bare bound is not 'throughout the run', and a figure for the whole run, such as an average or a total, has no 'when'.",
    distinctions: "A level at which the operation itself acts is a rule.",
  },
  case: {
    stage: "case",
    means:
      "one particular occurrence a run of the model should be able to reproduce, such as an incident behind the purpose or a typical day",
    examples: ["the 2 July overflow", "last Monday's backlog"],
    needs: [
      "what happened, in order",
      "which record or person each part comes from",
    ],
    recording:
      "Claims describe when it happened, the conditions it started from, when each thing was observed and how it ended.",
    distinctions: "A kind of happening that recurs is an event.",
  },
} as const satisfies Record<string, EntityKindRecord>;

export type EntityKind = keyof typeof entityKinds;

export const entityKindNames = Object.keys(entityKinds) as EntityKind[];

/** What the Ledger tools tell the model about a kind. */
export const describeEntityKind = (kind: EntityKind) => {
  const { means, examples, needs, recording, distinctions }: EntityKindRecord =
    entityKinds[kind];
  const quoted = examples.map((example) => `'${example}'`).join(", ");
  return [
    `${means}, e.g. ${quoted}.`,
    needs && `Find out: ${needs.join("; ")}.`,
    recording,
    distinctions,
  ]
    .filter((part) => part !== undefined)
    .join(" ");
};
