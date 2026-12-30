import { expect, test } from "vitest";

import { createSendBudget } from "./send-budget.ts";

test("a refund frees a place in the minute that counted the send, never in a later one", () => {
  let now = 0;
  const reserve = createSendBudget(() => now);
  const minute = () => Array.from({ length: 30 }, () => reserve("alice"));
  const [first, second] = minute();
  if (first?.allowed !== true || second?.allowed !== true) {
    throw new Error("The first sends were refused.");
  }
  first.refund();
  expect(reserve("alice").allowed).toBe(true);
  expect(reserve("alice")).toEqual({ allowed: false, retryAfterSeconds: 60 });

  now = 60_000;
  expect(minute().every(({ allowed }) => allowed)).toBe(true);
  second.refund();
  expect(reserve("alice").allowed).toBe(false);
});
