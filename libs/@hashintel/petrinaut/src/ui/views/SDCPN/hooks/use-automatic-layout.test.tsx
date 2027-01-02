/** @vitest-environment jsdom */
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { Activity } from "react";
import { afterEach, describe, expect, it } from "vitest";

import {
  defaultUserSettingsContextValue,
  UserSettingsContext,
} from "../../../../react/state/user-settings-context";
import { layoutStructureOf, useAutomaticLayout } from "./use-automatic-layout";

import type { ActiveNetDefinition } from "../../../../react/document/active-net-context";
import type { ReactNode } from "react";

const place = (id: string, x = 0) => ({
  id,
  name: id,
  colorId: null,
  dynamicsEnabled: false,
  x,
  y: 0,
});

/** `input` feeds `transition`, which fills `output`. Every node sits on the origin. */
const net: ActiveNetDefinition = {
  places: [place("output"), place("input")],
  transitions: [
    {
      id: "transition",
      name: "Transition",
      inputArcs: [{ placeId: "input", weight: 1, type: "standard" }],
      outputArcs: [{ placeId: "output", weight: 1 }],
      lambdaType: "predicate",
      lambdaCode: "",
      transitionKernelCode: "",
      x: 0,
      y: 0,
    },
  ],
  types: [],
  differentialEquations: [],
  parameters: [],
  componentInstances: [],
  fusions: [],
};

const withPlace = (id: string): ActiveNetDefinition => ({
  ...net,
  places: [...net.places, place(id)],
});

afterEach(cleanup);

const setup = ({
  on = true,
  initial = net,
}: { on?: boolean; initial?: ActiveNetDefinition } = {}) => {
  let automaticLayout = on;
  let current = initial;
  let netKey = "net";
  let shown = true;
  const { result, rerender } = renderHook(
    () => useAutomaticLayout(current, netKey),
    {
      wrapper: ({ children }: { children: ReactNode }) => (
        <UserSettingsContext
          value={{ ...defaultUserSettingsContextValue, automaticLayout }}
        >
          <Activity mode={shown ? "visible" : "hidden"}>{children}</Activity>
        </UserSettingsContext>
      ),
    },
  );

  return {
    result,
    laidOut: () =>
      waitFor(() => {
        expect(result.current.pending).toBe(false);
        expect(result.current.positions).not.toBeNull();
        return result.current.positions!;
      }),
    turn: (next: boolean) => {
      automaticLayout = next;
      rerender();
    },
    setShown: (next: boolean) => {
      shown = next;
      rerender();
    },
    show: (next: ActiveNetDefinition, key = netKey) => {
      current = next;
      netKey = key;
      rerender();
    },
  };
};

describe("useAutomaticLayout", () => {
  it("draws the positions the net holds while the option is off", () => {
    const { result } = setup({ on: false });
    expect(result.current).toEqual({ positions: null, pending: false });
  });

  it("is pending until the net is laid out, then places every node", async () => {
    const { result, laidOut } = setup();
    expect(result.current).toEqual({ positions: null, pending: true });

    const positions = await laidOut();
    expect([...positions.keys()].sort()).toEqual([
      "input",
      "output",
      "transition",
    ]);
  });

  it("places the nodes left to right in the order tokens flow", async () => {
    const { laidOut } = setup();
    const positions = await laidOut();

    expect(positions.get("input")!.x).toBeLessThan(
      positions.get("transition")!.x,
    );
    expect(positions.get("transition")!.x).toBeLessThan(
      positions.get("output")!.x,
    );
  });

  it("lays the net out when the option is turned on", async () => {
    const { result, laidOut, turn } = setup({ on: false });
    turn(true);
    expect(result.current.pending).toBe(true);
    expect((await laidOut()).size).toBe(3);
  });

  it("goes back to the positions the net holds when the option is turned off", async () => {
    const { result, laidOut, turn } = setup();
    await laidOut();
    turn(false);
    expect(result.current).toEqual({ positions: null, pending: false });
  });

  it("keeps the layout it has while a changed net is laid out again", async () => {
    const { result, laidOut, show } = setup();
    const before = await laidOut();

    show(withPlace("added"));
    expect(result.current).toEqual({ positions: before, pending: false });

    await waitFor(() => {
      expect(result.current.positions?.has("added")).toBe(true);
    });
  });

  it("keeps the same layout when the canvas is hidden and shown again", async () => {
    const { result, laidOut, setShown } = setup();
    const before = await laidOut();

    setShown(false);
    setShown(true);
    // Longer than a layout of this net takes to settle.
    await act(() => new Promise((resolve) => setTimeout(resolve, 100)));
    expect(result.current.positions).toBe(before);
  });

  it("is pending again for another net", async () => {
    const { result, laidOut, show } = setup();
    await laidOut();

    show(withPlace("other"), "another net");
    expect(result.current).toEqual({ positions: null, pending: true });
    expect((await laidOut()).has("other")).toBe(true);
  });

  it("draws a net it cannot lay out where the net holds its nodes", async () => {
    const [transition] = net.transitions;
    const { result } = setup({
      initial: {
        ...net,
        transitions: [
          {
            ...transition!,
            inputArcs: [{ placeId: "missing", weight: 1, type: "standard" }],
          },
        ],
      },
    });

    await waitFor(() => {
      expect(result.current.pending).toBe(false);
    });
    expect(result.current.positions).toBeNull();
  });
});

describe("layoutStructureOf", () => {
  it("is the same for a net whose nodes are renamed or moved", () => {
    expect(
      layoutStructureOf({
        ...net,
        places: net.places.map((item) => ({ ...item, name: "Renamed", x: 90 })),
      }),
    ).toBe(layoutStructureOf(net));
  });

  it("changes with a node, an arc or the order of the nodes", () => {
    const structure = layoutStructureOf(net);
    expect(layoutStructureOf(withPlace("added"))).not.toBe(structure);
    expect(
      layoutStructureOf({ ...net, places: [...net.places].reverse() }),
    ).not.toBe(structure);
    expect(
      layoutStructureOf({
        ...net,
        transitions: net.transitions.map((transition) => ({
          ...transition,
          outputArcs: [],
        })),
      }),
    ).not.toBe(structure);
  });
});
