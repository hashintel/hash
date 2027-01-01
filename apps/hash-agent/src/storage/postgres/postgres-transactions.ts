/**
 * Transactions on the app's PostgreSQL pool: one client from checkout to release, which failures of the connection are
 * transient, and how long an operation is retried through them.
 */
/* oxlint-disable eslint/no-await-in-loop -- A retry follows the attempt before it. */
import { performance } from "node:perf_hooks";
import { setTimeout as sleep } from "node:timers/promises";

import type { Context } from "@earendil-works/chord/context";
import type { Pool, PoolClient } from "pg";

/**
 * How long an operation keeps starting attempts after its first transient failure. A retry holds the Session's line,
 * so the window is short: long enough to ride out a dropped connection or a failover, short enough that an outage
 * fails the Session, which the host reopens.
 */
const transientRetryMs = 5_000;
const firstRetryDelayMs = 50;
const maxRetryDelayMs = 500;

const socketErrorCodes = new Set([
  "ECONNREFUSED",
  "ECONNRESET",
  "EPIPE",
  "ETIMEDOUT",
]);
const brokenConnectionMessages = new Set([
  "Connection terminated unexpectedly",
  "Connection terminated",
  "Client has encountered a connection error and is not queryable",
  "timeout exceeded when trying to connect",
]);
/** Server shutdown, crash or start (`57P01`–`57P03`), too many connections, serialization failure and deadlock. */
const transientSqlStates = new Set([
  "57P01",
  "57P02",
  "57P03",
  "53300",
  "40001",
  "40P01",
]);

/**
 * Whether `error` is a failure of the connection or of a transaction PostgreSQL rolled back as a whole, rather than of
 * the work: a pool that gave no connection in time, a broken socket, an ended session (SQLSTATE class `08` and the
 * codes above). Retrying such a failure is safe wherever it came before `COMMIT` was sent. Nothing else is transient:
 * a statement PostgreSQL rejected, a privilege, the fence, an invalid request.
 */
export const isTransientPostgresFailure = (error: unknown): boolean => {
  if (!(error instanceof Error)) {
    return false;
  }
  if (brokenConnectionMessages.has(error.message)) {
    return true;
  }
  const code = (error as { code?: unknown }).code;
  return (
    typeof code === "string" &&
    (socketErrorCodes.has(code) ||
      transientSqlStates.has(code) ||
      code.startsWith("08"))
  );
};

/**
 * Whether PostgreSQL itself answered `COMMIT` with an error, which rolls the transaction back. A session it ended is
 * `FATAL`, and class `08` and `40003` say the outcome is unknown.
 */
export const isRefusedCommit = (error: unknown): boolean => {
  const { severity, code } = error as { severity?: string; code?: string };
  return (
    severity === "ERROR" && code !== "40003" && code?.startsWith("08") === false
  );
};

/** A checked-out client's connection error also rejects its pending query; unheard, it would crash the process. */
const ignoreClientError = () => {};

/**
 * A client of `pool` once one is free, unless `signal` aborts first. `pg` cannot withdraw a waiting checkout: after the
 * abort, the client it eventually hands over is released at once, unused, and the caller is not kept waiting for it.
 */
const checkout = async (
  pool: Pool,
  signal: AbortSignal | undefined,
): Promise<PoolClient> => {
  signal?.throwIfAborted();
  const connecting = pool.connect();
  if (signal === undefined) {
    return connecting;
  }
  return new Promise<PoolClient>((resolve, reject) => {
    const onAbort = () => {
      connecting.then(
        (client) => {
          client.release();
        },
        () => {
          // No client to release.
        },
      );
      reject(signal.reason);
    };
    signal.addEventListener("abort", onAbort, { once: true });
    connecting.then(
      (client) => {
        signal.removeEventListener("abort", onAbort);
        resolve(client);
      },
      (error: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(error);
      },
    );
  });
};

/**
 * Run `run` in one transaction on a client of `pool`. `onCommit` runs as `COMMIT` is about to be sent: from then on a
 * rejection leaves the outcome unknown, unless PostgreSQL refused the `COMMIT` (`isRefusedCommit`). A client whose
 * `ROLLBACK` fails is destroyed rather than returned to the pool. `signal` ends a checkout still waited for
 * (`checkout`).
 */
export const inTransaction = async <T>(
  pool: Pool,
  begin: string,
  run: (client: PoolClient) => Promise<T>,
  onCommit: () => void = () => {},
  signal?: AbortSignal,
): Promise<T> => {
  const client = await checkout(pool, signal);
  client.on("error", ignoreClientError);
  const release = (destroy: boolean) => {
    client.removeListener("error", ignoreClientError);
    client.release(destroy);
  };
  try {
    await client.query(begin);
    const result = await run(client);
    onCommit();
    await client.query("COMMIT");
    release(false);
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
      release(false);
    } catch {
      release(true);
    }
    throw error;
  }
};

/**
 * Run `attempt` until it succeeds, or until it fails with an error `retryable` refuses, `transientRetryMs` after its
 * first failure, or once `context` is aborted.
 */
export const retrying = async <T>(
  attempt: () => Promise<T>,
  retryable: (error: unknown) => boolean,
  context: Context | undefined,
): Promise<T> => {
  let deadline: number | undefined;
  for (let delayMs = firstRetryDelayMs; ;) {
    try {
      return await attempt();
    } catch (error) {
      deadline ??= performance.now() + transientRetryMs;
      if (
        !retryable(error) ||
        performance.now() + delayMs > deadline ||
        context?.abortSignal?.aborted === true
      ) {
        throw error;
      }
      await sleep(delayMs);
      delayMs = Math.min(delayMs * 2, maxRetryDelayMs);
    }
  }
};
