import type { LiveToolEvent } from "../shared/live-tool-event";

/** One tool call's input as the model writes it, before the record holds the call. */
export type LiveToolInput = {
  readonly submissionId: string;
  readonly turnId: string;
  readonly toolCallId: string;
  readonly toolName: string;
  readonly inputText: string;
};

/** A pending call's input, with the sequence its first event took on its submission's stream. */
export type PendingLiveToolInput = LiveToolInput & {
  readonly startSequence: number;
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
  readonly pending: ReadonlyMap<string, PendingLiveToolInput>;
  /** Calls the record has held, whose later input is ignored. */
  readonly admitted: ReadonlySet<string>;
  /**
   * Turns the server finished, as `submissionId` and `turnId` keys, each with
   * the sequence its `turn-finished` event took.
   */
  readonly finishedTurns: ReadonlyMap<string, number>;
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
  finishedTurns: new Map(),
  finishedSubmissions: new Set(),
};

const turnKey = (submissionId: string, turnId: string) =>
  JSON.stringify([submissionId, turnId]);

const withoutPending = (
  pending: ReadonlyMap<string, PendingLiveToolInput>,
  drop: (input: PendingLiveToolInput) => boolean,
): ReadonlyMap<string, PendingLiveToolInput> => {
  const kept = [...pending].filter(([, input]) => !drop(input));
  return kept.length === pending.size ? pending : new Map(kept);
};

/**
 * Takes one event from a submission's live stream. A finished turn keeps the
 * input it left: the live stream and the record arrive separately, so the
 * record may not hold the turn's calls yet. `admitLiveToolInputs` drops it.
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
        finishedTurns: new Map(inputs.finishedTurns).set(
          turnKey(event.submissionId, event.turnId),
          event.sequence,
        ),
      };
    case "tool-input-start":
    case "tool-input-delta": {
      if (inputs.admitted.has(event.toolCallId)) {
        if (event.kind === "tool-input-delta") {
          return { ...inputs, lastSequences };
        }
        /*
         * The record held this call before the live stream started it, as
         * after a reload mid-submission. Its start still shows the record has
         * passed every turn of the submission that finished before it.
         */
        return {
          ...inputs,
          lastSequences,
          pending: withoutPending(inputs.pending, (input) => {
            const finishedAt = inputs.finishedTurns.get(
              turnKey(input.submissionId, input.turnId),
            );
            return (
              input.submissionId === event.submissionId &&
              finishedAt !== undefined &&
              finishedAt < event.sequence
            );
          }),
        };
      }
      const existing = inputs.pending.get(event.toolCallId);
      if (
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
          startSequence: existing?.startSequence ?? event.sequence,
        }),
      };
    }
  }
};

/**
 * Drops the input the record now holds, remembering every call the record has
 * held so later input for it is ignored, and the input of every submission it
 * shows settled. A finished turn's input the record never held belongs to a
 * superseded model attempt; it goes once the record holds a call the live
 * stream started after that turn finished, which shows the record has passed
 * the turn's end, whether the record holds that call before or after the live
 * stream starts it. An attempt that failed mid-call and whose retry writes no
 * call keeps its partial input until the submission settles.
 */
export const admitLiveToolInputs = (
  inputs: LiveToolInputs,
  record: LiveToolInputRecordFacts,
): LiveToolInputs => {
  const newlyHeld = [...record.toolCallIds].filter(
    (toolCallId) => !inputs.admitted.has(toolCallId),
  );
  /** Per submission, the latest start sequence of a pending call the record now holds. */
  const recordPassed = new Map<string, number>();
  for (const toolCallId of newlyHeld) {
    const held = inputs.pending.get(toolCallId);
    if (held === undefined) continue;
    const passed = recordPassed.get(held.submissionId);
    if (passed === undefined || held.startSequence > passed) {
      recordPassed.set(held.submissionId, held.startSequence);
    }
  }
  const isPassedTurn = (input: PendingLiveToolInput) => {
    const passed = recordPassed.get(input.submissionId);
    const finishedAt = inputs.finishedTurns.get(
      turnKey(input.submissionId, input.turnId),
    );
    return (
      passed !== undefined && finishedAt !== undefined && finishedAt < passed
    );
  };
  const pending = withoutPending(
    inputs.pending,
    (input) =>
      record.toolCallIds.has(input.toolCallId) ||
      record.settledSubmissionIds.has(input.submissionId) ||
      isPassedTurn(input),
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
