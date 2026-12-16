/**
 * @vitest-environment jsdom
 */
import { act, renderHook } from "@testing-library/react";
import { use, useState, useSyncExternalStore, type ReactNode } from "react";
import { describe, expect, it } from "vitest";

import { ActiveNetContext } from "../document/active-net-context";
import { SDCPNContext } from "../document/sdcpn-context";
import { EditorContext } from "./editor-context";
import { useOpenNetVisualizers } from "./use-open-net-visualizers";

import type { SDCPN } from "@hashintel/petrinaut-core";

const emptyNet = {
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
};

const definition: SDCPN = {
  ...emptyNet,
  visualizers: [
    { id: "map", name: "Map", code: "return null;" },
    { id: "queues", name: "Queues", code: "return null;" },
  ],
  components: [
    {
      ...emptyNet,
      id: "station",
      name: "Station",
      visualizers: [{ id: "bays", name: "Bays", code: "return null;" }],
    },
    { ...emptyNet, id: "bare", name: "Bare" },
  ],
};

/** A value a test sets from outside the tree that reads it. */
const createStore = <Value,>(initial: Value) => {
  let value = initial;
  const listeners = new Set<() => void>();
  return {
    get: () => value,
    set: (next: Value) => {
      value = next;
      for (const listener of listeners) listener();
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
};

/**
 * The hook over `definition`, with the editor's pick kept as the editor
 * keeps it. `open` opens a net and `setDefinition` edits the document.
 */
const renderOpenNetVisualizers = () => {
  const openNet = createStore<string | null>(null);
  const document = createStore(definition);
  const Wrapper = ({ children }: { children: ReactNode }) => {
    const editor = use(EditorContext);
    const sdcpn = use(SDCPNContext);
    const [shownIds, setShownIds] = useState<Record<string, string>>({});
    const activeComponentId = useSyncExternalStore(
      openNet.subscribe,
      openNet.get,
    );
    const petriNetDefinition = useSyncExternalStore(
      document.subscribe,
      document.get,
    );
    return (
      <SDCPNContext value={{ ...sdcpn, petriNetDefinition }}>
        <ActiveNetContext
          value={{ ...use(ActiveNetContext), activeComponentId }}
        >
          <EditorContext
            value={{
              ...editor,
              shownNetVisualizerIds: shownIds,
              showNetVisualizer: (netId, visualizerId) =>
                setShownIds((ids) => ({ ...ids, [netId]: visualizerId })),
            }}
          >
            {children}
          </EditorContext>
        </ActiveNetContext>
      </SDCPNContext>
    );
  };
  const { result } = renderHook(() => useOpenNetVisualizers(), {
    wrapper: Wrapper,
  });
  return {
    result,
    open: (componentId: string | null) => act(() => openNet.set(componentId)),
    setDefinition: (next: SDCPN) => act(() => document.set(next)),
  };
};

describe("useOpenNetVisualizers", () => {
  it("shows the first visualizer of a net none was picked for", () => {
    const { result } = renderOpenNetVisualizers();

    expect(result.current.visualizers.map(({ id }) => id)).toEqual([
      "map",
      "queues",
    ]);
    expect(result.current.shown?.id).toBe("map");
  });

  it("keeps the pick of each net", () => {
    const { result, open } = renderOpenNetVisualizers();

    act(() => result.current.show("queues"));
    expect(result.current.shown?.id).toBe("queues");

    open("station");
    expect(result.current.shown?.id).toBe("bays");

    open(null);
    expect(result.current.shown?.id).toBe("queues");
  });

  it("shows the first again once the picked one is removed", () => {
    const { result, setDefinition } = renderOpenNetVisualizers();
    act(() => result.current.show("queues"));

    setDefinition({
      ...definition,
      visualizers: definition.visualizers?.slice(0, 1),
    });

    expect(result.current.shown?.id).toBe("map");
  });

  it("shows nothing for a net with no visualizer", () => {
    const { result, open } = renderOpenNetVisualizers();

    open("bare");

    expect(result.current.visualizers).toEqual([]);
    expect(result.current.shown).toBeUndefined();
  });
});
