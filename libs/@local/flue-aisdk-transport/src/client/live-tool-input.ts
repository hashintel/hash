import type { LiveToolEvent } from "../shared/live-tool-event";

/** One tool call's input as the model writes it, before the record holds the call. */
export type LiveToolInput = {
  readonly submissionId: string;
  readonly turnId: string;
  readonly toolCallId: string;
  readonly toolName: string;
  readonly inputText: string;
};

/**
 * What the live channel has said so far, reduced to the input still worth
 * showing. Each value is replaced, never mutated, so an unchanged state keeps
 * its identity.
 */
export type LiveToolInputs = {
  /** The last sequence taken from each submission's stream; a replay at or below it is dropped. */
  readonly lastSequences: ReadonlyMap<string, number>;
  /** Input not yet held by the record, by `toolCallId`, in the order it started. */
  readonly pending: ReadonlyMap<string, LiveToolInput>;
  /** Calls the record has held, whose later input is ignored. */
  readonly admitted: ReadonlySet<string>;
  /** Turns the server finished, as `submissionId` and `turnId` keys. */
  readonly finishedTurns: ReadonlySet<string>;
  readonly finishedSubmissions: ReadonlySet<string>;
};

/** What the observed record says about the live input. */
export type LiveToolInputRecordFacts = {
  /** Every tool call the record holds. */
  readonly toolCallIds: ReadonlySet<string>;
  /** Every submission the record shows settled. */
  readonly settledSubmissionIds: ReadonlySet<string>;
};

export const emptyLiveToolInputs: LiveToolInputs = {
  lastSequences: new Map(),
  pending: new Map(),
  admitted: new Set(),
  finishedTurns: new Set(),
  finishedSubmissions: new Set(),
};

const turnKey = (submissionId: string, turnId: string) =>
  JSON.stringify([submissionId, turnId]);

const withoutPending = (
  pending: ReadonlyMap<string, LiveToolInput>,
  drop: (input: LiveToolInput) => boolean,
): ReadonlyMap<string, LiveToolInput> => {
  const kept = [...pending].filter(([, input]) => !drop(input));
  return kept.length === pending.size ? pending : new Map(kept);
};

/**
 * Takes one event from a submission's live stream. A finished turn drops the
 * input it left unheld, which is how a superseded model attempt's input goes:
 * an attempt whose call reached the record is dropped by `admitLiveToolInputs`.
 */
export const acceptLiveToolEvent = (
  inputs: LiveToolInputs,
  event: LiveToolEvent,
): LiveToolInputs => {
  const lastSequence = inputs.lastSequences.get(event.submissionId);
  if (
    inputs.finishedSubmissions.has(event.submissionId) ||
    (lastSequence !== undefined && event.sequence <= lastSequence)
  ) {
    return inputs;
  }
  const lastSequences = new Map(inputs.lastSequences).set(
    event.submissionId,
    event.sequence,
  );
  switch (event.kind) {
    case "submission-finished":
      return {
        ...inputs,
        lastSequences,
        pending: withoutPending(
          inputs.pending,
          (input) => input.submissionId === event.submissionId,
        ),
        finishedSubmissions: new Set(inputs.finishedSubmissions).add(
          event.submissionId,
        ),
      };
    case "turn-finished":
      return {
        ...inputs,
        lastSequences,
        pending: withoutPending(
          inputs.pending,
          (input) =>
            input.submissionId === event.submissionId &&
            input.turnId === event.turnId,
        ),
        finishedTurns: new Set(inputs.finishedTurns).add(
          turnKey(event.submissionId, event.turnId),
        ),
      };
    case "tool-input-start":
    case "tool-input-delta": {
      const existing = inputs.pending.get(event.toolCallId);
      if (
        inputs.admitted.has(event.toolCallId) ||
        inputs.finishedTurns.has(turnKey(event.submissionId, event.turnId)) ||
        (existing !== undefined &&
          (existing.turnId !== event.turnId ||
            existing.toolName !== event.toolName))
      ) {
        return { ...inputs, lastSequences };
      }
      const delta =
        event.kind === "tool-input-delta" ? event.inputTextDelta : "";
      return {
        ...inputs,
        lastSequences,
        pending: new Map(inputs.pending).set(event.toolCallId, {
          submissionId: event.submissionId,
          turnId: event.turnId,
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          inputText: (existing?.inputText ?? "") + delta,
        }),
      };
    }
  }
};

/**
 * Drops the input the record now holds, remembering every call the record has
 * held so later input for it is ignored, and the input of every submission it
 * shows settled.
 */
export const admitLiveToolInputs = (
  inputs: LiveToolInputs,
  record: LiveToolInputRecordFacts,
): LiveToolInputs => {
  const newlyHeld = [...record.toolCallIds].filter(
    (toolCallId) => !inputs.admitted.has(toolCallId),
  );
  const pending = withoutPending(
    inputs.pending,
    (input) =>
      record.toolCallIds.has(input.toolCallId) ||
      record.settledSubmissionIds.has(input.submissionId),
  );
  if (pending === inputs.pending && newlyHeld.length === 0) {
    return inputs;
  }
  return {
    ...inputs,
    pending,
    admitted:
      newlyHeld.length === 0
        ? inputs.admitted
        : new Set([...inputs.admitted, ...newlyHeld]),
  };
};
