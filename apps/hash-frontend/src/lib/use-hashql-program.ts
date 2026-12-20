import { Record, Result } from "effect";
import { useCallback, useEffect, useState, useSyncExternalStore } from "react";

import { Program } from "@local/hashql";

import { registerPrincipalScopedReset } from "../shared/principal-scoped-state";
import { runFrontendHashql } from "./hashql-client";

import type { Client, Type } from "@local/hashql";

interface State {
  readonly value?: unknown;
  readonly error?: unknown;
  readonly loading: boolean;
  /** Whether a run has ended since the entry was last idle. */
  readonly ended: boolean;
}

interface Entry {
  state: State;
  /** Aborts the run under way, the only one whose result the entry takes. */
  controller?: AbortController;
  readonly listeners: Set<() => void>;
}

/** The state before a first run. A change of principal makes a new one. */
let idle: State = { loading: false, ended: false };

const jExprs = new WeakMap<Program.Program.Any, string>();

/** One entry per program and input values, for as long as a mounted component uses them. */
const entries = new Map<string, Entry>();

/** Counts the changes of principal, so that a component drops a value it kept from before one. */
let principals = 0;

const jExprOf = (program: Program.Program.Any): string => {
  let jExpr = jExprs.get(program);
  if (jExpr === undefined) {
    jExpr = Result.getOrThrow(Program.compile(program));
    jExprs.set(program, jExpr);
  }
  return jExpr;
};

/**
 * Two programs with the same J-Expr share a key, and so do two input values that the Graph reads
 * as the same JSON.
 */
const keyOf = (
  program: Program.Program.Any,
  values: Record.ReadonlyRecord<string, unknown>,
): string => {
  // SAFETY: `Program.Value.inputs` encodes the values it is given and looks for no others. Only its
  // type asks for a value of every input, and `now` has none until a run.
  const inputs = Result.getOrThrow(
    Program.Value.inputs(program, values as never),
  );

  return `${jExprOf(program)}\n${JSON.stringify(
    Record.toEntries(inputs).sort(([left], [right]) =>
      left.localeCompare(right),
    ),
  )}`;
};

const publish = (entry: Entry, state: State) => {
  // eslint-disable-next-line no-param-reassign -- the entry is the store
  entry.state = state;
  for (const listener of entry.listeners) {
    listener();
  }
};

const stop = (entry: Entry) => {
  entry.controller?.abort();
  // eslint-disable-next-line no-param-reassign -- the entry is the store
  entry.controller = undefined;
};

/**
 * Rejects when its run fails. A run that another run or an abort has taken the entry from resolves
 * when it settles.
 */
const start = (
  entry: Entry,
  execute: (signal: AbortSignal) => Promise<{ readonly value: unknown }>,
): Promise<void> => {
  stop(entry);

  const controller = new AbortController();
  // eslint-disable-next-line no-param-reassign -- the entry is the store
  entry.controller = controller;
  publish(entry, {
    value: entry.state.value,
    loading: true,
    ended: entry.state.ended,
  });

  const settle = (state: State): boolean => {
    const isCurrent = entry.controller === controller;
    if (isCurrent) {
      // eslint-disable-next-line no-param-reassign -- the entry is the store
      entry.controller = undefined;
      publish(entry, state);
    }
    return isCurrent;
  };

  return execute(controller.signal).then(
    ({ value }) => {
      settle({ value, loading: false, ended: true });
    },
    (error: unknown) => {
      const failed = {
        value: entry.state.value,
        error,
        loading: false,
        ended: true,
      };
      if (settle(failed)) {
        throw error;
      }
    },
  );
};

// A result holds what the Graph showed one principal, and a run that started under that principal
// must not publish under the next.
registerPrincipalScopedReset(() => {
  principals += 1;
  idle = { loading: false, ended: false };

  for (const entry of entries.values()) {
    stop(entry);
    entry.state = idle;
  }

  // The reset runs while the provider of the principal renders, where React refuses an update of
  // another component. Every entry answers idle from here on, and its components hear of it once
  // that render has returned.
  queueMicrotask(() => {
    for (const entry of entries.values()) {
      for (const listener of entry.listeners) {
        listener();
      }
    }
  });
});

/** A program that reads its time from the Integer input `now`. */
type ReadsNow<P> =
  Program.Program.Inputs<P> extends { readonly now: Type.PrimitiveInteger }
    ? P
    : never;

/** The inputs of `P` that a component provides, which are all but `now`. */
type Provided<P> = Omit<Program.Program.Inputs<P>, "now">;

/**
 * Runs a HashQL program as the signed-in user and keeps its value.
 *
 * Every run reads at the browser's time when it starts, passed in milliseconds as the input `now`.
 *
 * The components that use one program with the same `values` share a run and its result. A
 * component that mounts beside one receives the value of the last run at once, and the program
 * runs again unless a run is under way. The run is aborted once the last of them unmounts or
 * changes its `values`, and when the signed-in user changes.
 *
 * `refetch` starts a run in place of the one under way and settles with it: it rejects when that
 * run fails, and resolves when another run or an abort has taken its place.
 */
export const useHashqlProgram = <
  P extends Program.Program.Any,
  const V extends Program.Value.Inputs<Provided<P>>,
>(
  program: ReadsNow<P>,
  values: V & Program.Value.Inputs.Exact<Provided<P>, V>,
  {
    skip = false,
    pollInterval = 0,
    keepPrevious = false,
  }: {
    /** Runs nothing, and `refetch` does nothing. */
    readonly skip?: boolean;
    /** The milliseconds between two runs, or 0 to run the program only when a component mounts. */
    readonly pollInterval?: number;
    /** Answers the value of the previous `values` until the first run with new ones has ended. */
    readonly keepPrevious?: boolean;
  } = {},
): {
  value: Client.Output.Of<P>["value"] | undefined;
  error: unknown;
  loading: boolean;
  refetch: () => Promise<void>;
} => {
  const key = keyOf(program, values);

  const state = useSyncExternalStore(
    useCallback(
      (listener) => {
        let entry = entries.get(key);
        if (!entry) {
          entry = { state: idle, listeners: new Set() };
          entries.set(key, entry);
        }
        entry.listeners.add(listener);

        const subscribed = entry;
        return () => {
          subscribed.listeners.delete(listener);
          if (subscribed.listeners.size === 0) {
            stop(subscribed);
            entries.delete(key);
          }
        };
      },
      [key],
    ),
    () => entries.get(key)?.state ?? idle,
    () => idle,
  );

  const { value, error, loading, ended } = state;

  // The value of the `values` before these, as their entry held it when the component left them.
  const [previous, setPrevious] = useState<{
    readonly key: string;
    readonly principal: number;
    readonly value?: unknown;
  }>({ key, principal: principals });
  if (previous.key !== key) {
    const left = entries.get(previous.key)?.state;
    setPrevious(
      left?.ended
        ? { key, principal: principals, value: left.value }
        : { ...previous, key },
    );
  }
  const kept =
    keepPrevious && previous.principal === principals
      ? previous.value
      : undefined;

  const refetch = useCallback(async () => {
    const entry = entries.get(key);
    if (skip || !entry) {
      return;
    }

    await start(entry, (signal) =>
      runFrontendHashql(
        program,
        // SAFETY: `values` holds every input of `program` but `now`.
        { ...values, now: BigInt(Date.now()) } as never,
        { signal },
      ),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `key` names `program` and `values`
  }, [key, skip]);

  // An entry is idle before its first run and after a change of principal, which leaves a mounted
  // component without a value until the program runs again. Each change of principal makes a new
  // idle state, so that the program runs again for a component that rendered the one before.
  const idleState = loading || ended ? undefined : state;

  useEffect(() => {
    if (skip) {
      return;
    }

    const run = () => {
      if (entries.get(key)?.state.loading !== true) {
        // The entry holds the failure of its run.
        refetch().catch(() => undefined);
      }
    };

    run();

    if (pollInterval > 0) {
      const interval = setInterval(run, pollInterval);
      return () => clearInterval(interval);
    }
  }, [key, skip, pollInterval, refetch, idleState]);

  return {
    // SAFETY: only a run of `program` writes the entry of `key`, which names `program`, and a kept
    // value is of a program this call took before, all of which are a `P`.
    value: (ended ? value : kept) as Client.Output.Of<P>["value"] | undefined,
    error,
    loading: loading || (!skip && idleState !== undefined),
    refetch,
  };
};
