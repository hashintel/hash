import { afterEach, expect, test, vi } from "vitest";

import {
  hashTurnBudget,
  turnSubmissionsPerMinute,
  type TurnWindows,
} from "./hash-turn-limit";

afterEach(() => {
  vi.useRealTimers();
});

test("each actor may start 30 turns in a fixed minute; a refusal says when the window ends and is not counted", () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const windows: TurnWindows = new Map();
  const admit = hashTurnBudget({ windows });
  expect(turnSubmissionsPerMinute).toBe(30);

  for (let turn = 0; turn < 30; turn++)
    expect(admit("hash:a")).toEqual({ allowed: true });
  vi.setSystemTime(Date.now() + 20_500);
  expect(admit("hash:a")).toEqual({ allowed: false, retryAfterSeconds: 40 });
  expect(admit("hash:a")).toEqual({ allowed: false, retryAfterSeconds: 40 });
  expect(windows.get("hash:a")?.count).toBe(30);
  // Another actor has a window of its own.
  expect(admit("hash:b")).toEqual({ allowed: true });

  vi.setSystemTime(Date.now() + 39_499);
  expect(admit("hash:a")).toEqual({ allowed: false, retryAfterSeconds: 1 });
  vi.setSystemTime(Date.now() + 1);
  expect(admit("hash:a")).toEqual({ allowed: true });
  expect(windows.get("hash:a")?.count).toBe(1);
});

test("opening a window removes every ended one", () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  const windows: TurnWindows = new Map();
  const admit = hashTurnBudget({ windows });
  admit("hash:a");
  admit("hash:b");
  vi.setSystemTime(Date.now() + 60_000);
  admit("hash:c");
  expect([...windows.keys()]).toEqual(["hash:c"]);
});

test("budgets count together only when they share their windows", () => {
  const shared: TurnWindows = new Map();
  const [first, second, separate] = [
    hashTurnBudget({ windows: shared }),
    hashTurnBudget({ windows: shared }),
    hashTurnBudget(),
  ];
  for (let turn = 0; turn < 15; turn++) {
    first("hash:a");
    second("hash:a");
  }
  expect(first("hash:a")).toMatchObject({ allowed: false });
  expect(second("hash:a")).toMatchObject({ allowed: false });
  expect(separate("hash:a")).toEqual({ allowed: true });
});
