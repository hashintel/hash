import { expect, it, vi } from "vitest";

import { createPluginLeases } from "./plugin-leases";

it("turns off what is still on, and each thing once", () => {
  const leases = createPluginLeases();
  const turnOff = vi.fn<(name: string) => void>();
  const turnOn = leases.leased((name: string) => () => turnOff(name));

  const endFirst = turnOn("first");
  turnOn("second");
  endFirst();
  expect(turnOff.mock.calls).toEqual([["first"]]);

  leases.endAll();
  endFirst();
  leases.endAll();
  expect(turnOff.mock.calls).toEqual([["first"], ["second"]]);
});
