import { expect, test } from "vitest";

import { toPetrinautId } from "@hashintel/petrinaut-core";

import { namesId } from "./net-element-ids";

test("a written ID names its stored ID, and nothing else", () => {
  expect(namesId("queue", toPetrinautId("queue"))).toBe(true);
  expect(namesId("other", toPetrinautId("queue"))).toBe(false);
  expect(namesId(undefined, "queue")).toBe(false);
});
