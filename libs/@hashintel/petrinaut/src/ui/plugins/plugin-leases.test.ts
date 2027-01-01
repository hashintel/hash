import { expect, it, vi } from "vitest";

import { createPluginLeases } from "./plugin-leases";

const setup = () => {
  const leases = createPluginLeases();
  const turnOff = vi.fn<(name: string) => void>();
  const turnOn = vi.fn((name: string) => () => turnOff(name));

  return { leases, turnOn, turnOff, leased: leases.leased(turnOn) };
};

it("turns off what is still on, and each thing once", () => {
  const { leases, leased, turnOff } = setup();
  const release = leases.hold();

  const endFirst = leased("first");
  leased("second");
  endFirst();
  expect(turnOff.mock.calls).toEqual([["first"]]);

  release();
  endFirst();
  expect(turnOff.mock.calls).toEqual([["first"], ["second"]]);
});

it("turns nothing on after its host has gone, until one holds it again", () => {
  const { leases, leased, turnOn, turnOff } = setup();
  leases.hold()();

  leased("late")();
  expect(turnOn).not.toHaveBeenCalled();
  expect(turnOff).not.toHaveBeenCalled();

  // React's Strict Mode ends the effects of a host and runs them again.
  const release = leases.hold();
  leased("again");
  release();
  expect(turnOff.mock.calls).toEqual([["again"]]);
});
