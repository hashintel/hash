import { expect, test } from "vitest";

import { getDecision } from "./get-decision.js";

test("picks the clearly fitting option", { timeout: 60_000 }, async () => {
  const answer = await getDecision({
    input: "I was charged twice for my order, please refund one payment.",
    question: {
      instructions: "Which team should handle this message?",
      options: [
        { value: "Billing", description: "Payments, invoices and refunds" },
        { value: "Technical support" },
        { value: "Shipping", description: "Delivery and tracking" },
      ],
    },
    cachePartition: "00000000-0000-4000-8000-000000000001",
  });

  expect(answer).toMatchObject({ status: "ok", choice: "Billing" });

  if (answer.status !== "ok") {
    return;
  }

  expect(answer.probabilities.map(({ value }) => value)).toEqual([
    "Billing",
    "Technical support",
    "Shipping",
  ]);
  expect(answer.confidence).toBeGreaterThan(0.5);
  expect(answer.confidence).toBeLessThanOrEqual(1);
});
