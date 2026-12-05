import { expect, test } from "vitest";

import { namesId } from "./net-element-ids";

test("a written ID names the element stored under it, and nothing else", () => {
  expect(namesId("Queue", "Queue")).toBe(true);
  expect(namesId("queue", "Queue")).toBe(false);
  expect(namesId("Other", "Queue")).toBe(false);
  expect(namesId(undefined, "Queue")).toBe(false);
});
