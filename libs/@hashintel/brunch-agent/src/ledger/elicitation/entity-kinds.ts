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
  thing: {
    stage: "system",
    means:
      "what moves through the system and is counted, transformed or consumed",
    examples: ["orders", "blanks", "samples"],
  },
  signal: {
    stage: "system",
    means:
      "information about the operation, or an instruction to it, that can be stale, lost or late",
    examples: ["the level reading", "the stop command"],
    recording:
      "Claims describe what it reports or commands, how often it is sent and how it can fail.",
    distinctions:
      "The physical condition it reports or changes is a separate entity.",
  },
  location: {
    stage: "system",
    means:
      "a place things are in or move between, where position matters to the answer",
    examples: ["site B", "ward 3"],
    distinctions: "When its capacity can run out, it is a resource.",
  },
  resource: {
    stage: "system",
    means:
      "something a step needs and holds while it runs, whose capacity can run out",
    examples: ["the dryer", "forklifts", "nurses on shift"],
    recording: "Claims describe its capacity.",
  },
  activity: {
    stage: "system",
    means: "a step that takes time and turns inputs into outputs",
    examples: ["drying", "inspection"],
  },
  actor: {
    stage: "system",
    means:
      "a person, team, organisation or device that performs steps or makes decisions",
    examples: [
      "the planner",
      "quality control",
      "the level sensor",
      "the pump controller",
    ],
    distinctions: "When only how many are free matters, it is a resource.",
  },
  rule: {
    stage: "system",
    means: "a policy that decides what happens next",
    examples: [
      "rush orders jump the queue",
      "reorder when stock falls below 20",
    ],
    distinctions:
      "When the USER wants to compare versions of it, it is a lever.",
  },
  event: {
    stage: "system",
    means:
      "something that happens at a moment rather than taking time, often from outside",
    examples: ["a machine breaks down", "a delivery arrives"],
  },
  flow: {
    stage: "system",
    means:
      "a route things take through several activities from start to finish",
    examples: ["order to dispatch", "the rework loop"],
  },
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
  metric: {
    stage: "output",
    means: "a quantity measured from a run that the answer is judged by",
    examples: ["waiting time", "weekly output"],
  },
  direction: {
    stage: "output",
    means: "an objective to maximise or minimise a metric",
    examples: ["minimise waiting time"],
    recording: "Claims describe which metric and which direction.",
  },
  target: {
    stage: "output",
    means: "a desired value of a metric that would count as success",
    examples: ["the waiting-time service standard"],
    recording:
      "Claims describe the metric, its desired value and when it must be reached, with the event a window starts from, e.g. 'within 54 hours of signed pickup'. While the USER has not said when, an open claim says so; a figure for the whole run, such as an average or a total, has no 'when'.",
  },
  lever: {
    stage: "input",
    means: "something the USER can change and wants to compare settings of",
    examples: ["number of shifts", "reorder point"],
  },
  limit: {
    stage: "input",
    means: "a bound on what may be set or spent",
    examples: ["the hiring cap", "the overtime budget"],
    recording: "Claims describe what is bounded and its value.",
    distinctions:
      "A resource's own capacity is a claim about that resource, not a limit.",
  },
  optimum: {
    stage: "input",
    means:
      "a setting of one or more levers to find, best by the directions it balances, rather than a value already chosen",
    examples: ["the best staffing level"],
    recording: "Claims link it to its levers and directions.",
  },
  threshold: {
    stage: "output",
    means: "a bound a run's outcome must not cross",
    examples: ["the maximum acceptable patient wait"],
    recording:
      "Claims describe the metric, its bound and when it must hold, in the USER's units: throughout the run, within a window of a named event ('below 9.5 MW within 5 minutes of each utility loss'), or until something happens, and whether that must happen. While the USER has not said when, an open claim says so; a bare bound is not 'throughout the run', and a figure for the whole run, such as an average or a total, has no 'when'.",
    distinctions: "A level at which the operation itself acts is a rule.",
  },
  horizon: {
    stage: "scope",
    means: "a simulated time span the model runs over",
    examples: ["the staffing horizon", "the investment horizon"],
    recording: "Claims describe its duration.",
    distinctions:
      'A restriction the USER says holds "always" or "never", with no shorter period, holds throughout it.',
  },
  boundary: {
    stage: "scope",
    means:
      "an inclusion, exclusion or interface with something outside the model",
    examples: ["the supplier boundary"],
    recording: "Claims describe where the model stops and what crosses it.",
  },
  externality: {
    stage: "output",
    means: "an effect on something outside the model",
    examples: ["downstream congestion", "neighbourhood noise"],
    recording: "Claims describe the effect and who or what it affects.",
  },
  case: {
    stage: "case",
    means:
      "one particular occurrence a run of the model should be able to reproduce, such as an incident behind the purpose or a typical day",
    examples: ["the 2 July overflow", "last Monday's backlog"],
    recording:
      "Claims describe when it happened, the conditions it started from, what was observed in order and when, how it ended, and the source (a log, a trend, memory). A kind of happening that recurs is an event.",
  },
} as const satisfies Record<string, EntityKindRecord>;

export type EntityKind = keyof typeof entityKinds;

export const entityKindNames = Object.keys(entityKinds) as EntityKind[];

/** What the Ledger tools tell the model about a kind. */
export const describeEntityKind = (kind: EntityKind) => {
  const { means, examples, recording, distinctions }: EntityKindRecord =
    entityKinds[kind];
  const quoted = examples.map((example) => `'${example}'`).join(", ");
  return [`${means}, e.g. ${quoted}.`, recording, distinctions]
    .filter((part) => part !== undefined)
    .join(" ");
};
