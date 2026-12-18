/**
 * The smoke drivers' read of a request ledger that `count-provider-requests.ts`
 * writes. A ledger persists across runs, and one written before the meter
 * stopped recording error bodies still holds them, so each line is read as
 * the fields the meter records now and nothing else. Every line still counts:
 * an old request uses the budget as a new one does.
 */
import { existsSync, readFileSync } from "node:fs";

export type LedgerLine = {
  readonly event: string;
  readonly n?: number;
  readonly path?: string;
  readonly used?: number;
  readonly budget?: number;
  readonly status?: number;
  /** A refusal's provider error code, when the meter lists it as safe. */
  readonly errorCode?: string;
  readonly tools?: number;
  readonly additionalTools?: readonly number[];
  readonly promptCacheKey?: boolean;
  readonly at?: string;
  readonly pid?: number;
};

const numberField = (value: unknown) =>
  typeof value === "number" ? value : undefined;
const stringField = (value: unknown) =>
  typeof value === "string" ? value : undefined;

/** `fields` without those that are `undefined`. */
const definedFields = <Fields extends object>(fields: Fields) =>
  Object.fromEntries(
    Object.entries(fields).filter(([, value]) => value !== undefined),
  ) as Partial<Fields>;

/** `line`'s fields as the meter records them, each dropped when absent or of another type. */
const ledgerLine = (line: Record<string, unknown>): LedgerLine => {
  const fields: Omit<LedgerLine, "event"> = {
    n: numberField(line.n),
    path: stringField(line.path),
    used: numberField(line.used),
    budget: numberField(line.budget),
    status: numberField(line.status),
    errorCode: stringField(line.errorCode),
    tools: numberField(line.tools),
    additionalTools: Array.isArray(line.additionalTools)
      ? line.additionalTools.filter(
          (count): count is number => typeof count === "number",
        )
      : undefined,
    promptCacheKey:
      typeof line.promptCacheKey === "boolean"
        ? line.promptCacheKey
        : undefined,
    at: stringField(line.at),
    pid: numberField(line.pid),
  };
  return { event: stringField(line.event) ?? "", ...definedFields(fields) };
};

/** The ledger at `path`, one line per request, response or refusal; empty when there is none. */
export const readLedgerLines = (path: string): LedgerLine[] =>
  existsSync(path)
    ? readFileSync(path, "utf8")
        .split("\n")
        .filter((line) => line !== "")
        .map((line) => ledgerLine(JSON.parse(line) as Record<string, unknown>))
    : [];
