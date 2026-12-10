import { expect, test } from "vitest";

import { defaultServerLimits } from "../hash-agent-server";
import { limitsFromEnvironment } from "./limits-from-environment";

test("an empty environment gives the defaults", () => {
  expect(limitsFromEnvironment({})).toEqual(defaultServerLimits);
  expect(defaultServerLimits).toEqual({
    maxTurns: 100,
    maxConcurrentRequests: 16,
    abandonedTurnMs: 600_000,
    restartLimit: 5,
  });
});

test("a blank variable gives its default", () => {
  expect(limitsFromEnvironment({ HASH_AGENT_MAX_TURNS: " " }).maxTurns).toBe(
    100,
  );
});

test("valid values override the defaults", () => {
  expect(
    limitsFromEnvironment({
      HASH_AGENT_MAX_TURNS: "3",
      HASH_AGENT_MAX_CONCURRENT_REQUESTS: "1",
      HASH_AGENT_ABANDONED_TURN_MS: " 2500 ",
      HASH_AGENT_RESTART_LIMIT: "7",
    }),
  ).toEqual({
    maxTurns: 3,
    maxConcurrentRequests: 1,
    abandonedTurnMs: 2500,
    restartLimit: 7,
  });
});

test("no variable takes Infinity", () => {
  for (const name of [
    "HASH_AGENT_MAX_TURNS",
    "HASH_AGENT_MAX_CONCURRENT_REQUESTS",
    "HASH_AGENT_ABANDONED_TURN_MS",
    "HASH_AGENT_RESTART_LIMIT",
  ]) {
    expect(() => limitsFromEnvironment({ [name]: "Infinity" })).toThrow(name);
  }
});

test.each(["0", "-1", "1.5", "ten", "1e400", "-Infinity", "0x"])(
  "%j throws for every variable",
  (raw) => {
    for (const name of [
      "HASH_AGENT_MAX_TURNS",
      "HASH_AGENT_MAX_CONCURRENT_REQUESTS",
      "HASH_AGENT_ABANDONED_TURN_MS",
      "HASH_AGENT_RESTART_LIMIT",
    ]) {
      expect(() => limitsFromEnvironment({ [name]: raw })).toThrow(name);
    }
  },
);
