/**
 * Shapes of Clay's public API (`https://api.clay.com/public/v0`) as documented at https://developers.clay.com, narrowed
 * to the routine-run endpoints the client calls.
 */

/** One row of a routine run, as sent to `POST /routines/{routineId}/run`. */
export type ClayRoutineRunItem = {
  /** Chosen by the caller; Clay returns it on the item's result so results can be matched to inputs. */
  id: string;
  /** Keyed by the routine's input names, such as `Company Identifier`. */
  inputs: Record<string, unknown>;
};

/** One item of `GET /routines/run/{runId}/results`, narrowed only to the fields validated on arrival. */
export type RawRoutineRunResultItem = {
  id: string;
  /** `complete` or `failed`. A completed item whose routine found nothing has an empty `result`. */
  status: string;
  /** Keyed by the routine's output names. Its contents are routine-specific and validated per routine. */
  result?: unknown;
  error?: unknown;
};

/**
 * A validated page of `GET /routines/run/{runId}/results`: `in_progress` while the run is going, then `complete` with
 * paged `data` and an optional `cursor` while pages remain.
 */
export type RawRoutineRunResultsPage =
  | {
      status: "in_progress";
      total: number;
      finished: number;
    }
  | {
      status: "complete";
      total: number;
      finished: number;
      data: RawRoutineRunResultItem[];
      cursor?: string;
    };
