/** What the visitor asks to import: every net, the ones they pick, or none. */
export type ImportChoice = "all" | "some" | "none";

/** How the import of one net ended. `failure` is null when it was imported. */
export type NetOutcome = { id: string; failure: string | null };

/**
 * Where the import stands: the visitor chooses, the chosen nets are imported
 * one after another, and the result is shown. The choice stays readable in
 * every step, so the step being left can still be drawn while it fades.
 */
export type ImportFlow = {
  step: "choosing" | "importing" | "finished";
  choice: ImportChoice;
  /** The nets ticked in the list. Read only while `choice` is "some". */
  picked: readonly string[];
  /** The text the list is narrowed by. */
  query: string;
  /** The nets of the current run, in the order they are imported. */
  queue: readonly string[];
  /** How each net ended. A net tried again replaces its earlier outcome. */
  outcomes: readonly NetOutcome[];
};

export type ImportFlowEvent =
  | { type: "chose"; choice: ImportChoice }
  | { type: "picked"; ids: readonly string[] }
  | { type: "unpicked"; ids: readonly string[] }
  | { type: "searched"; query: string }
  | { type: "started"; ids: readonly string[] }
  | { type: "settled"; outcome: NetOutcome }
  | { type: "finished" };

/** The flow as it opens: every net would be imported, and every net is ticked. */
export const startImportFlow = (ids: readonly string[]): ImportFlow => ({
  step: "choosing",
  choice: "all",
  picked: ids,
  query: "",
  queue: [],
  outcomes: [],
});

const without = (
  ids: readonly string[],
  removed: readonly string[],
): string[] => {
  const dropped = new Set(removed);
  return ids.filter((id) => !dropped.has(id));
};

const choosing = (flow: ImportFlow, event: ImportFlowEvent): ImportFlow => {
  switch (event.type) {
    case "chose":
      return { ...flow, choice: event.choice };
    case "picked":
      return {
        ...flow,
        picked: [...flow.picked, ...without(event.ids, flow.picked)],
      };
    case "unpicked":
      return { ...flow, picked: without(flow.picked, event.ids) };
    case "searched":
      return { ...flow, query: event.query };
    default:
      return flow;
  }
};

/**
 * The flow after an event. The choice changes only while choosing. A run
 * starts from the choice or from the result, where it tries failed nets again.
 */
export const advanceImportFlow = (
  flow: ImportFlow,
  event: ImportFlowEvent,
): ImportFlow => {
  switch (event.type) {
    case "started":
      return flow.step === "importing"
        ? flow
        : {
            ...flow,
            step: "importing",
            queue: event.ids,
            outcomes: flow.outcomes.filter(
              (outcome) => !event.ids.includes(outcome.id),
            ),
          };
    case "settled":
      return flow.step === "importing"
        ? {
            ...flow,
            outcomes: [
              ...flow.outcomes.filter(
                (outcome) => outcome.id !== event.outcome.id,
              ),
              event.outcome,
            ],
          }
        : flow;
    case "finished":
      return { ...flow, step: "finished" };
    default:
      return flow.step === "choosing" ? choosing(flow, event) : flow;
  }
};

/** The nets the current choice imports, in the order of `ids`. */
export const netsToImport = (
  flow: ImportFlow,
  ids: readonly string[],
): string[] => {
  if (flow.choice === "none") {
    return [];
  }
  if (flow.choice === "all") {
    return [...ids];
  }
  const picked = new Set(flow.picked);
  return ids.filter((id) => picked.has(id));
};

/** How far the current run is: the nets that ended, of the nets it holds. */
export const runProgress = (
  flow: ImportFlow,
): { settled: number; total: number } => {
  const queued = new Set(flow.queue);
  return {
    settled: flow.outcomes.filter((outcome) => queued.has(outcome.id)).length,
    total: flow.queue.length,
  };
};

/** The net the current run is importing now, or null between runs. */
export const netInFlight = (flow: ImportFlow): string | null => {
  if (flow.step !== "importing") {
    return null;
  }
  const settled = new Set(flow.outcomes.map((outcome) => outcome.id));
  return flow.queue.find((id) => !settled.has(id)) ?? null;
};

/** What the import did, for the page that opened it. */
/** What a flow did to the nets. Each list keeps the order the nets were given in. */
export type ImportReport = {
  /** The nets that were imported. */
  imported: string[];
  /** The nets whose import failed. */
  failed: string[];
  /** The nets the visitor left where they were. */
  left: string[];
};

export const reportOf = (
  flow: ImportFlow,
  ids: readonly string[],
): ImportReport => {
  const failureOf = new Map(
    flow.outcomes.map((outcome) => [outcome.id, outcome.failure]),
  );
  return {
    imported: ids.filter((id) => failureOf.get(id) === null),
    failed: ids.filter((id) => typeof failureOf.get(id) === "string"),
    left: ids.filter((id) => !failureOf.has(id)),
  };
};
