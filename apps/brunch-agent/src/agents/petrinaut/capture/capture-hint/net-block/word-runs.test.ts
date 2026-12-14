import { expect, test } from "vitest";

import { wordRunsFound } from "./word-runs.ts";

const words = (text: string) => (text === "" ? [] : text.split(" "));

test("finds each pattern whose words appear together and in order in any text", () => {
  const { found, holding } = wordRunsFound(
    ["pump", "duty pump", "pump duty", "level", "a b c", "b c", ""].map(words),
    ["the duty pump stops", "a b x b c"].map(words),
  );
  expect(found).toEqual([true, true, false, false, false, true, false]);
  expect(holding).toEqual([true, true]);
});

test("finds a pattern that starts inside a longer near-match", () => {
  const { found } = wordRunsFound(
    ["a a b", "a b"].map(words),
    ["a a a b"].map(words),
  );
  expect(found).toEqual([true, true]);
});

test("says which texts hold none of the patterns", () => {
  const { holding } = wordRunsFound(
    ["reservoir level"].map(words),
    ["level of the reservoir", "reservoir level", ""].map(words),
  );
  expect(holding).toEqual([false, true, false]);
});
