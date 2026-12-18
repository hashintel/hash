import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, expect, test } from "vitest";

import { readLedgerLines } from "./ledger-lines";

const directories: string[] = [];
afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

const ledgerOf = (lines: readonly Record<string, unknown>[]) => {
  const directory = mkdtempSync(join(tmpdir(), "smoke-ledger-"));
  directories.push(directory);
  const path = join(directory, "requests.jsonl");
  writeFileSync(
    path,
    lines.map((line) => `${JSON.stringify(line)}\n`).join(""),
  );
  return path;
};

test("a ledger line written before error bodies were dropped is read without its body, and still counts", () => {
  const path = ledgerOf([
    { event: "request", n: 1, path: "/v1/responses", tools: 3, pid: 7 },
    {
      event: "response",
      n: 1,
      status: 400,
      error: '{"error":{"message":"Echoed request text for account acct-1"}}',
      at: "2026-12-01T10:00:00.000Z",
      pid: 7,
    },
    { event: "response", n: 2, status: 429, errorCode: "rate_limit_error" },
  ]);
  const lines = readLedgerLines(path);
  expect(lines).toEqual([
    { event: "request", n: 1, path: "/v1/responses", tools: 3, pid: 7 },
    {
      event: "response",
      n: 1,
      status: 400,
      at: "2026-12-01T10:00:00.000Z",
      pid: 7,
    },
    { event: "response", n: 2, status: 429, errorCode: "rate_limit_error" },
  ]);
  expect(JSON.stringify(lines)).not.toContain("acct-1");
  expect(lines.filter(({ event }) => event === "request")).toHaveLength(1);
});

test("a missing ledger reads as no lines", () => {
  expect(readLedgerLines(join(tmpdir(), "no-such-smoke-ledger.jsonl"))).toEqual(
    [],
  );
});
