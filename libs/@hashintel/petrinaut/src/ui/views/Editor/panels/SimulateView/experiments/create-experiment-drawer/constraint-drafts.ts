/**
 * The Constraints section's state as plain data, and the transitions the
 * section applies to it: one ordered list of parameter and state rows, each
 * state row carrying the pass threshold it is judged against.
 */
import type { ConstraintDraft } from "./constraint-lsp";

export type ConstraintDraftsState = {
  rows: ConstraintDraft[];
};

/** The pass threshold in percent, the complement of the default alpha 0.05. */
export const DEFAULT_PASS_THRESHOLD_PERCENT = 95;

export const EMPTY_CONSTRAINT_DRAFTS: ConstraintDraftsState = { rows: [] };

export const addConstraintDraft = (
  state: ConstraintDraftsState,
  draft: ConstraintDraft,
): ConstraintDraftsState => ({ ...state, rows: [...state.rows, draft] });

export const updateConstraintDraftCode = (
  state: ConstraintDraftsState,
  draftId: string,
  code: string,
): ConstraintDraftsState => ({
  ...state,
  rows: state.rows.map((row) => (row.id === draftId ? { ...row, code } : row)),
});

/** Replace a metric row's source and the code it brings along. */
export const updateConstraintDraftSource = (
  state: ConstraintDraftsState,
  draftId: string,
  sourceId: string | null,
  code: string,
): ConstraintDraftsState => ({
  ...state,
  rows: state.rows.map((row) =>
    row.id === draftId ? { ...row, sourceId, code } : row,
  ),
});

/** Set a metric row's pass threshold in percent (null while blank). */
export const updateConstraintDraftThreshold = (
  state: ConstraintDraftsState,
  draftId: string,
  passThresholdPercent: number | null,
): ConstraintDraftsState => ({
  ...state,
  rows: state.rows.map((row) =>
    row.id === draftId ? { ...row, passThresholdPercent } : row,
  ),
});

export const removeConstraintDraft = (
  state: ConstraintDraftsState,
  draftId: string,
): ConstraintDraftsState => ({
  ...state,
  rows: state.rows.filter((row) => row.id !== draftId),
});

/** Whether any row ranges over the simulation state, which is what a pass threshold judges. */
export const hasStateConstraintDraft = (
  state: ConstraintDraftsState,
): boolean => state.rows.some((row) => row.space === "state");
