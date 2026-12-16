import { afterEach, beforeEach, expect, it, vi } from "vitest";

import {
  createJsonDocHandle,
  createPetrinaut,
  createReadableStore,
} from "@hashintel/petrinaut-core";

import { createVisualizerDefinitionStore } from "./visualizer-definition-store";

import type { DocChangeEvent, SDCPN } from "@hashintel/petrinaut-core";

const initial: SDCPN = {
  places: [
    {
      id: "place",
      name: "Place",
      x: 0,
      y: 0,
      colorId: null,
      dynamicsEnabled: false,
      visualizerCode: "initial",
    },
  ],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
};
const setup = (definition = initial) => {
  const instance = createPetrinaut({
    document: createJsonDocHandle({ initial: definition }),
  });
  const view = createVisualizerDefinitionStore(
    instance.definition,
    instance.handle,
  );
  const listener = vi.fn();
  const unsubscribe = view.subscribe(listener);
  const edit = (visualizerCode: string) =>
    instance.mutations.updatePlace({
      placeId: instance.definition.get().places[0]!.id,
      update: { visualizerCode },
    });
  return { instance, view, listener, unsubscribe, edit };
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("keeps each real document mutation while coalescing sanitized UI snapshots", () => {
  const { instance, view, listener, unsubscribe, edit } = setup();
  const before = view.get();
  for (let index = 0; index < 20; index++) {
    edit(`code ${index}`);
    expect(instance.handle.doc()?.places[0]?.visualizerCode).toBe(
      `code ${index}`,
    );
    expect(instance.definition.get().places[0]?.visualizerCode).toBe(
      `code ${index}`,
    );
    vi.advanceTimersByTime(10);
  }
  expect(view.get()).toBe(before);
  expect(listener).not.toHaveBeenCalled();
  vi.advanceTimersByTime(120);
  expect(view.get()).toBe(instance.definition.get());
  expect(listener).toHaveBeenCalledTimes(1);
  unsubscribe();
  instance.dispose();
});

it("flushes on interaction, structural changes, and visualizer toggles", () => {
  const { instance, view, unsubscribe, edit } = setup();
  edit("draft");
  view.flush();
  expect(view.get()).toBe(instance.definition.get());
  edit("new draft");
  const placeId = instance.definition.get().places[0]!.id;
  instance.mutations.updatePlace({ placeId, update: { name: "Renamed" } });
  expect(view.get()).toBe(instance.definition.get());
  instance.mutations.updatePlace({
    placeId,
    update: { visualizerCode: undefined },
  });
  expect(view.get()).toBe(instance.definition.get());
  unsubscribe();
  instance.dispose();
});

it("bounds continuous typing latency and cancels work on unsubscribe", () => {
  const { instance, view, listener, unsubscribe, edit } = setup();
  for (let index = 0; index < 50; index++) {
    edit(`code ${index}`);
    vi.advanceTimersByTime(10);
  }
  expect(listener).toHaveBeenCalledTimes(1);
  expect(view.get()).toBe(instance.definition.get());
  edit("last edit");
  unsubscribe();
  vi.advanceTimersByTime(1000);
  expect(listener).toHaveBeenCalledTimes(1);
  const unsubscribeAgain = view.subscribe(listener);
  expect(view.get()).toBe(instance.definition.get());
  unsubscribeAgain();
  instance.dispose();
});

it("coalesces component visualizers and flushes changes to other component fields", () => {
  const { instance, view, unsubscribe } = setup({
    ...initial,
    components: [{ ...initial, id: "component", name: "Component" }],
  });
  const before = view.get();
  const component = instance.definition.get().components![0]!;
  instance.mutations.updatePlace({
    targetComponentId: component.id,
    placeId: component.places[0]!.id,
    update: { visualizerCode: "component code" },
  });
  expect(view.get()).toBe(before);
  instance.mutations.updatePlace({
    targetComponentId: component.id,
    placeId: component.places[0]!.id,
    update: { name: "Renamed" },
  });
  expect(view.get()).toBe(instance.definition.get());
  unsubscribe();
  instance.dispose();
});

it("coalesces edits to the code of a net's visualizers, the root net's and a component's", () => {
  const { instance, view, listener, unsubscribe } = setup({
    ...initial,
    visualizers: [
      { id: "overview", name: "Overview", code: "root code" },
      { id: "queues", name: "Queues", code: "second code" },
    ],
    components: [
      {
        ...initial,
        id: "component",
        name: "Component",
        visualizers: [{ id: "detail", name: "Detail", code: "component code" }],
      },
    ],
  });
  const before = view.get();
  const definition = instance.definition.get();
  const componentId = definition.components![0]!.id;
  const [, queues] = definition.visualizers!;

  instance.mutations.updateNetVisualizer({
    visualizerId: queues!.id,
    update: { code: "second draft" },
  });
  instance.mutations.updateNetVisualizer({
    visualizerId: definition.components![0]!.visualizers![0]!.id,
    update: { code: "component draft" },
    targetComponentId: componentId,
  });
  expect(instance.definition.get().visualizers?.[1]?.code).toBe("second draft");
  expect(view.get()).toBe(before);
  expect(listener).not.toHaveBeenCalled();
  vi.advanceTimersByTime(120);
  expect(view.get()).toBe(instance.definition.get());
  expect(listener).toHaveBeenCalledTimes(1);

  // A rename, a removal and a new visualizer are no edits to code: each
  // shows at once.
  instance.mutations.updateNetVisualizer({
    visualizerId: queues!.id,
    update: { name: "Lines" },
  });
  expect(view.get()).toBe(instance.definition.get());
  instance.mutations.removeNetVisualizer({ visualizerId: queues!.id });
  expect(view.get()).toBe(instance.definition.get());
  instance.mutations.addNetVisualizer({
    id: "map",
    name: "Map",
    code: "new code",
  });
  expect(view.get()).toBe(instance.definition.get());
  unsubscribe();
  instance.dispose();
});

it.each([undefined, "remote"] as const)(
  "immediately publishes snapshots without local patches (%s)",
  (source) => {
    const definition = createReadableStore(initial);
    let notify = (_event: DocChangeEvent) => {};
    const view = createVisualizerDefinitionStore(definition, {
      subscribe: (listener) => {
        notify = listener;
        return () => {};
      },
    });
    const unsubscribe = view.subscribe(vi.fn());
    const next = structuredClone(initial);
    definition.set(next);
    notify({
      next,
      source,
      patches: source
        ? [
            {
              op: "replace",
              path: ["places", 0, "visualizerCode"],
              value: "remote code",
            },
          ]
        : undefined,
    });
    expect(view.get()).toBe(next);
    unsubscribe();
  },
);
