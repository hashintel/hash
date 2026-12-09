import { brunchEnv } from "../env.ts";

/**
 * How a Brunch build turn is shaped. `closing-commit`: separate net-change
 * tools, then one closing `ledger_commit` that records the account, the
 * reasons for the changes and what the checks showed. `three-move`: the
 * account committed first, the net changed through one `net_change` tool
 * whose calls carry their reasons, and a closing commit of what checks and
 * runs showed.
 */
export const turnShapes = ["closing-commit", "three-move"] as const;

export type TurnShape = (typeof turnShapes)[number];

export const defaultTurnShape: TurnShape = "closing-commit";

export const isTurnShape = (value: string): value is TurnShape =>
  turnShapes.some((shape) => shape === value);

/** The turn shape `BRUNCH_TURN_SHAPE` sets, read when the server starts. */
export const selectTurnShape = (
  environment: NodeJS.ProcessEnv = process.env,
): TurnShape => {
  const value = environment[brunchEnv.turnShape];
  if (!value) return defaultTurnShape;
  if (!isTurnShape(value))
    throw new Error(
      `Unsupported ${brunchEnv.turnShape}: expected ${turnShapes.join(" or ")}`,
    );
  return value;
};
