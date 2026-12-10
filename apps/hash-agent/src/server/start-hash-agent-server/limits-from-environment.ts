/**
 * The server's limits from the process environment, each over its default
 * (`defaultServerLimits`):
 *
 * - `HASH_AGENT_MAX_TURNS` (100): tool rounds one run takes at most.
 * - `HASH_AGENT_MAX_CONCURRENT_REQUESTS` (16): model requests in flight
 *   at once in the process.
 * - `HASH_AGENT_ABANDONED_TURN_MS` (600000, ten minutes): how long a
 *   running turn goes unwatched, with no claimed browser call, before it is
 *   aborted.
 * - `HASH_AGENT_RESTART_LIMIT` (Pi Durable's `DEFAULT_RESTART_LIMIT`,
 *   5): restarts in a row after which Pi Durable ends a task a crash keeps
 *   cutting off (`settings.restartLimit`).
 *
 * A value that is not a number of the right kind throws, so a typo does not
 * silently run on the default.
 */
import {
  type Environment,
  integerFromEnvironment,
} from "../../shared/integer-from-environment";
import {
  defaultServerLimits,
  type HashAgentServerLimits,
} from "../hash-agent-server";

const variables = {
  maxTurns: "HASH_AGENT_MAX_TURNS",
  maxConcurrentRequests: "HASH_AGENT_MAX_CONCURRENT_REQUESTS",
  abandonedTurnMs: "HASH_AGENT_ABANDONED_TURN_MS",
  restartLimit: "HASH_AGENT_RESTART_LIMIT",
} as const satisfies Record<keyof HashAgentServerLimits, string>;

export const limitsFromEnvironment = (
  environment: Environment,
): HashAgentServerLimits => ({
  maxTurns: integerFromEnvironment(
    environment,
    variables.maxTurns,
    defaultServerLimits.maxTurns,
    { infinite: false },
  ),
  maxConcurrentRequests: integerFromEnvironment(
    environment,
    variables.maxConcurrentRequests,
    defaultServerLimits.maxConcurrentRequests,
    { infinite: false },
  ),
  abandonedTurnMs: integerFromEnvironment(
    environment,
    variables.abandonedTurnMs,
    defaultServerLimits.abandonedTurnMs,
    { infinite: false },
  ),
  restartLimit: integerFromEnvironment(
    environment,
    variables.restartLimit,
    defaultServerLimits.restartLimit,
    { infinite: false },
  ),
});
