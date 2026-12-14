import { expect, test } from "vitest";

import { isSameRevisionTime } from "./revision-time";

test.each([
  {
    name: "equal",
    listed: "2026-10-24T00:00:00.123Z",
    history: "2026-10-24T00:00:00.123Z",
    same: true,
  },
  {
    name: "rounded down",
    listed: "2026-10-24T00:00:00.123456000Z",
    history: "2026-10-24T00:00:00.123Z",
    same: true,
  },
  {
    name: "rounded up",
    listed: "2026-10-24T00:00:00.123500000Z",
    history: "2026-10-24T00:00:00.124Z",
    same: true,
  },
  {
    name: "rounded up to the next second",
    listed: "2026-10-24T00:00:00.999600000Z",
    history: "2026-10-24T00:00:01.000Z",
    same: true,
  },
  {
    name: "the revision a millisecond later",
    listed: "2026-10-24T00:00:00.123100000Z",
    history: "2026-10-24T00:00:00.124Z",
    same: false,
  },
  {
    name: "the revision a millisecond earlier",
    listed: "2026-10-24T00:00:00.123500000Z",
    history: "2026-10-24T00:00:00.123Z",
    same: false,
  },
  {
    name: "another revision",
    listed: "2026-10-24T00:00:00.123456000Z",
    history: "2026-10-24T00:00:02.123Z",
    same: false,
  },
])("$name", ({ listed, history, same }) => {
  expect(isSameRevisionTime(listed, history)).toBe(same);
  expect(isSameRevisionTime(history, listed)).toBe(same);
});
