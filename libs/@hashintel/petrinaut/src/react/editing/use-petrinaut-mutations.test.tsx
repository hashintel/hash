/**
 * @vitest-environment jsdom
 */
import { act, renderHook } from "@testing-library/react";
import { describe, expect, test, vi } from "vitest";

import {
  NotificationsContext,
  type AddNotificationInput,
} from "../notifications/context";
import {
  createWrapper,
  emptySdcpn,
  type WrapperOptions,
} from "./editor-test-harness";
import { usePetrinautMutations } from "./use-petrinaut-mutations";

import type { SDCPN } from "@hashintel/petrinaut-core";
import type { ReactNode } from "react";

const makeSDCPN = (partial?: Partial<SDCPN>): SDCPN => ({
  ...emptySdcpn,
  ...partial,
});

describe("usePetrinautMutations", () => {
  test("gives the same mutations while nothing they read changes", () => {
    const { Wrapper } = createWrapper();
    const { result, rerender } = renderHook(usePetrinautMutations, {
      wrapper: Wrapper,
    });
    const mutations = result.current;

    rerender();

    expect(result.current).toBe(mutations);
  });

  test("guards every mutation of the instance", () => {
    const { Wrapper, instance } = createWrapper();
    const { result } = renderHook(usePetrinautMutations, {
      wrapper: Wrapper,
    });

    expect(Object.keys(result.current)).toEqual(
      Object.keys(instance.mutations),
    );
  });

  describe("when not readonly", () => {
    test("addPlace mutates SDCPN", () => {
      const { Wrapper, instance } = createWrapper();
      const { result } = renderHook(usePetrinautMutations, {
        wrapper: Wrapper,
      });

      act(() => {
        result.current.addPlace({
          id: "Place1",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        });
      });

      const places = instance.definition.get().places;
      expect(places).toHaveLength(1);
      expect(places[0]!.id).toBe("Place1");
    });
  });

  test("adds a metric and a constraint to the document, whichever net is open", () => {
    const { Wrapper, instance } = createWrapper();
    const { result } = renderHook(usePetrinautMutations, {
      wrapper: Wrapper,
    });

    act(() => {
      result.current.addMetric({ id: "m1", name: "Metric 1", code: "" });
      result.current.addConstraint({
        id: "c1",
        name: "Constraint 1",
        expression: "",
      });
      result.current.updateConstraint({
        constraintId: toPetrinautId("c1"),
        update: { expression: "1 < 2" },
      });
    });

    expect(instance.definition.get().metrics).toHaveLength(1);
    expect(instance.definition.get().constraints).toEqual([
      { id: toPetrinautId("c1"), name: "Constraint 1", expression: "1 < 2" },
    ]);

    act(() => {
      result.current.removeConstraint({ constraintId: toPetrinautId("c1") });
    });
    expect(instance.definition.get().constraints).toEqual([]);
  });

  describe("readonly enforcement", () => {
    test("mutations no-op when host readonly prop is true", () => {
      const { Wrapper, instance } = createWrapper({ readonly: true });
      const { result } = renderHook(usePetrinautMutations, {
        wrapper: Wrapper,
      });

      act(() => {
        result.current.addPlace({
          id: "Queue",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        });
      });

      expect(instance.definition.get().places).toHaveLength(0);
    });

    test("mutations no-op when globalMode is simulate", () => {
      const { Wrapper, instance } = createWrapper({ globalMode: "simulate" });
      const { result } = renderHook(usePetrinautMutations, {
        wrapper: Wrapper,
      });

      act(() => {
        result.current.addPlace({
          id: "Queue",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        });
      });

      expect(instance.definition.get().places).toHaveLength(0);
    });

    test("mutations no-op when simulation is Running/Paused/Complete", () => {
      for (const state of ["Running", "Paused", "Complete"] as const) {
        const { Wrapper, instance } = createWrapper({ simulationState: state });
        const { result } = renderHook(usePetrinautMutations, {
          wrapper: Wrapper,
        });

        act(() => {
          result.current.addPlace({
            id: "Queue",
            colorId: null,
            dynamicsEnabled: false,
            x: 0,
            y: 0,
          });
        });

        expect(instance.definition.get().places).toHaveLength(0);
      }
    });

    test("scenario mutations still work in simulate mode", () => {
      const { Wrapper, instance } = createWrapper({ globalMode: "simulate" });
      const { result } = renderHook(usePetrinautMutations, {
        wrapper: Wrapper,
      });

      act(() => {
        result.current.addScenario({
          id: "baseline",
          scenarioParameters: [],
          parameterOverrides: {},
          initialState: { type: "per_place", content: {} },
        });
      });

      expect(instance.definition.get().scenarios ?? []).toHaveLength(1);
    });

    test("scenario mutations are blocked by host readonly", () => {
      const { Wrapper, instance } = createWrapper({ readonly: true });
      const { result } = renderHook(usePetrinautMutations, {
        wrapper: Wrapper,
      });

      act(() => {
        result.current.addScenario({
          id: "baseline",
          scenarioParameters: [],
          parameterOverrides: {},
          initialState: { type: "per_place", content: {} },
        });
      });

      expect(instance.definition.get().scenarios ?? []).toHaveLength(0);
    });
  });

  describe("in an editor that only composes", () => {
    test("a mutation beyond composing shows the reason and does nothing", () => {
      const addNotification = vi.fn((_notice: AddNotificationInput) => "");
      const { Wrapper, instance } = createWrapper({
        rules: { edit: "compose" },
      });
      const { result } = renderHook(usePetrinautMutations, {
        wrapper: ({ children }: { children: ReactNode }) => (
          <NotificationsContext value={{ addNotification }}>
            <Wrapper>{children}</Wrapper>
          </NotificationsContext>
        ),
      });

      act(() => {
        result.current.addPlace({
          id: "Queue",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        });
      });

      expect(instance.definition.get().places).toHaveLength(0);
      expect(addNotification.mock.calls[0]?.[0].message).toBe(
        "This editor only places and connects the components it is given.",
      );
    });

    test("a mutation that composes goes through", () => {
      const sdcpn = makeSDCPN({
        places: [
          {
            id: "Queue",
            colorId: null,
            dynamicsEnabled: false,
            x: 0,
            y: 0,
          },
        ],
      });
      const { Wrapper, instance } = createWrapper({
        sdcpn,
        rules: { edit: "compose" },
      });
      const { result } = renderHook(usePetrinautMutations, {
        wrapper: Wrapper,
      });

      act(() => {
        result.current.commitNodePositions({
          commits: [
            { id: "Queue", itemType: "place", position: { x: 100, y: 200 } },
          ],
        });
      });

      expect(instance.definition.get().places[0]!.x).toBe(100);
    });
  });

  test("each mutation says whether it went through", () => {
    const place = {
      id: "Queue",
      colorId: null,
      dynamicsEnabled: false,
      x: 0,
      y: 0,
    };
    const added = (options: WrapperOptions) => {
      const { Wrapper } = createWrapper(options);
      const { result } = renderHook(usePetrinautMutations, {
        wrapper: Wrapper,
      });
      let went: boolean | undefined;
      act(() => {
        went = result.current.addPlace(place);
      });
      return went;
    };

    expect(added({})).toBe(true);
    expect(added({ readonly: true })).toBe(false);
    expect(added({ rules: { edit: "compose" } })).toBe(false);
  });
});

test.each([
  [{ readonly: true }, "This document is read-only."],
  [{ globalMode: "simulate" }, "Switch to Edit to change this net."],
  [{ simulationState: "Paused" }, "Reset the simulation to edit this net."],
] satisfies [WrapperOptions, string][])(
  "explains blocked mutations for %j",
  (options, message) => {
    const { Wrapper, instance } = createWrapper(options);
    const addNotification = vi.fn(() => "notice");
    const { result } = renderHook(usePetrinautMutations, {
      wrapper: ({ children }) => (
        <Wrapper>
          <NotificationsContext value={{ addNotification }}>
            {children}
          </NotificationsContext>
        </Wrapper>
      ),
    });
    act(() => {
      result.current.addPlace({
        id: "Blocked",
        colorId: null,
        dynamicsEnabled: false,
        x: 0,
        y: 0,
      });
    });
    expect(instance.definition.get().places).toHaveLength(0);
    expect(addNotification).toHaveBeenCalledWith(
      expect.objectContaining({ message, tone: "neutral" }),
    );
  },
);

test("allowed scenario mutations in Simulate stay quiet", () => {
  const { Wrapper, instance } = createWrapper({ globalMode: "simulate" });
  const addNotification = vi.fn(() => "notice");
  const { result } = renderHook(usePetrinautMutations, {
    wrapper: ({ children }) => (
      <Wrapper>
        <NotificationsContext value={{ addNotification }}>
          {children}
        </NotificationsContext>
      </Wrapper>
    ),
  });
  act(() => {
    result.current.addScenario({
      id: "baseline",
      scenarioParameters: [],
      parameterOverrides: {},
      initialState: { type: "per_place", content: {} },
    });
  });
  expect(instance.definition.get().scenarios).toHaveLength(1);
  expect(addNotification).not.toHaveBeenCalled();
});

describe("visualizer edits during simulation", () => {
  const place = {
    id: "Queue",
    colorId: null,
    dynamicsEnabled: false,
    x: 0,
    y: 0,
    visualizerCode: "original",
  };
  test.each(["Running", "Paused", "Complete"] as const)(
    "allows only visualizer updates while %s",
    (simulationState) => {
      const { Wrapper, instance } = createWrapper({
        sdcpn: makeSDCPN({ places: [place] }),
        simulationState,
      });
      const { result } = renderHook(usePetrinautMutations, {
        wrapper: Wrapper,
      });
      act(() => {
        result.current.updatePlace({
          placeId: "Queue",
          update: { visualizerCode: "edited" },
        });
      });
      expect(instance.definition.get().places[0]?.visualizerCode).toBe(
        "edited",
      );
      act(() => {
        result.current.updatePlace({
          placeId: "Queue",
          update: { visualizerCode: "blocked", description: "Changed" },
        });
      });
      expect(instance.definition.get().places[0]?.visualizerCode).toBe(
        "edited",
      );
      expect(instance.definition.get().places[0]?.description).toBeUndefined();
      act(() => {
        result.current.updatePlace({
          placeId: "Queue",
          update: { visualizerCode: undefined },
        });
      });
      expect(
        instance.definition.get().places[0]?.visualizerCode,
      ).toBeUndefined();
    },
  );
  test.each([false, true])(
    "respects host read-only in simulate mode: %s",
    (readonly) => {
      const { Wrapper, instance } = createWrapper({
        sdcpn: makeSDCPN({ places: [place] }),
        globalMode: "simulate",
        readonly,
      });
      const { result } = renderHook(usePetrinautMutations, {
        wrapper: Wrapper,
      });
      act(() => {
        result.current.updatePlace({
          placeId: "Queue",
          update: { visualizerCode: "edited" },
        });
      });
      expect(instance.definition.get().places[0]?.visualizerCode).toBe(
        readonly ? "original" : "edited",
      );
    },
  );
});

describe("renameEntity", () => {
  const placeOf = (id: string) => ({
    id,
    colorId: null,
    dynamicsEnabled: false,
    x: 0,
    y: 0,
  });
  const sdcpn = makeSDCPN({
    places: [placeOf("Queue")],
    metrics: [{ id: "throughput", code: "return 0;" }],
    scenarios: [
      {
        id: "baseline",
        scenarioParameters: [
          { id: "population", type: "integer", default: 10 },
        ],
        parameterOverrides: {},
        initialState: { type: "per_place", content: {} },
      },
    ],
    components: [
      {
        id: "PackingLine",
        places: [placeOf("Buffer")],
        transitions: [],
        types: [],
        differentialEquations: [],
        parameters: [],
      },
    ],
  });

  type Rename = Parameters<
    ReturnType<typeof usePetrinautMutations>["renameEntity"]
  >[0];

  /** The hook over `sdcpn`, with what it sends to the instance and what it tells the user. */
  const setup = (options: WrapperOptions = {}) => {
    const { Wrapper, instance } = createWrapper({ sdcpn, ...options });
    const sent = vi.spyOn(instance.mutations, "renameEntity");
    const addNotification = vi.fn((_notice: AddNotificationInput) => "");
    const { result } = renderHook(usePetrinautMutations, {
      wrapper: ({ children }: { children: ReactNode }) => (
        <NotificationsContext value={{ addNotification }}>
          <Wrapper>{children}</Wrapper>
        </NotificationsContext>
      ),
    });
    const rename = (input: Rename) => {
      let went: boolean | undefined;
      act(() => {
        went = result.current.renameEntity(input);
      });
      return went;
    };
    return { instance, sent, addNotification, rename };
  };

  /** A rename of each kind that belongs to the document, and where its id is read. */
  const documentRenames: [Rename, (document: SDCPN) => string | undefined][] = [
    [
      { kind: "component", id: "PackingLine", to: "Packing" },
      (document) => document.components?.[0]?.id,
    ],
    [
      { kind: "metric", id: "throughput", to: "flow" },
      (document) => document.metrics?.[0]?.id,
    ],
    [
      { kind: "scenario", id: "baseline", to: "seasonal" },
      (document) => document.scenarios?.[0]?.id,
    ],
    [
      {
        kind: "scenarioParameter",
        id: "population",
        to: "size",
        ownerId: "baseline",
      },
      (document) => document.scenarios?.[0]?.scenarioParameters[0]?.id,
    ],
  ];

  test("renames an entity of a net in the net that is open", () => {
    const { instance, sent, rename } = setup({
      activeComponentId: "PackingLine",
    });

    expect(rename({ kind: "place", id: "Buffer", to: "Store" })).toBe(true);

    expect(sent).toHaveBeenCalledWith({
      kind: "place",
      id: "Buffer",
      to: "Store",
      targetComponentId: "PackingLine",
    });
    const document = instance.definition.get();
    expect(document.components?.[0]?.places[0]?.id).toBe("Store");
    expect(document.places[0]?.id).toBe("Queue");
  });

  test.each(documentRenames)(
    "renames what belongs to the document there, whichever net is open: %j",
    (input, idIn) => {
      const { instance, sent, rename } = setup({
        activeComponentId: "PackingLine",
      });

      expect(rename(input)).toBe(true);

      // As it was given: no component to look in.
      expect(sent).toHaveBeenCalledWith(input);
      expect(idIn(instance.definition.get())).toBe(input.to);
    },
  );

  test.each(
    documentRenames
      .map(([input]) => input)
      .filter(({ kind }) => kind !== "component"),
  )(
    "renames what the Simulate panel manages in Simulate mode and during a run: %j",
    (input) => {
      for (const options of [
        { globalMode: "simulate" },
        { simulationState: "Running" },
      ] satisfies WrapperOptions[]) {
        const { addNotification, rename } = setup(options);

        expect(rename(input)).toBe(true);
        expect(addNotification).not.toHaveBeenCalled();
      }
    },
  );

  test.each([
    { kind: "place", id: "Queue", to: "Line" },
    { kind: "component", id: "PackingLine", to: "Packing" },
  ] satisfies Rename[])(
    "refuses in Simulate mode a rename of what a net is made of: %j",
    (input) => {
      const { instance, addNotification, rename } = setup({
        globalMode: "simulate",
      });

      expect(rename(input)).toBe(false);

      expect(instance.definition.get()).toEqual(sdcpn);
      expect(addNotification).toHaveBeenCalledWith(
        expect.objectContaining({
          message: "Switch to Edit to change this net.",
        }),
      );
    },
  );

  test("refuses every rename in a document the host made read-only", () => {
    const { instance, rename } = setup({
      globalMode: "simulate",
      readonly: true,
    });

    expect(rename({ kind: "metric", id: "throughput", to: "flow" })).toBe(
      false,
    );
    expect(instance.definition.get().metrics?.[0]?.id).toBe("throughput");
  });
});
