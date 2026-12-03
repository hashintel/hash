/**
 * @vitest-environment jsdom
 */
import { act, cleanup, render, renderHook } from "@testing-library/react";
import { use, useState, type ReactNode } from "react";
import { afterEach, describe, expect, test, vi } from "vitest";

import {
  createJsonDocHandle,
  createPetrinaut,
  type Petrinaut,
  type SDCPN,
  type SelectionItem,
  type SelectionMap,
} from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../document/active-net-context";
import { ActiveNetProvider } from "../document/active-net-provider";
import {
  defaultPetrinautNavigationState,
  type PetrinautNavigationController,
  type PetrinautNavigationState,
} from "../navigation/navigation";
import { PetrinautNavigationProvider } from "../navigation/navigation-provider";
import { PetrinautDocumentProvider } from "../petrinaut-provider-layers";
import { useEditorState } from "../state/editor-context";
import { EditorProvider } from "../state/editor-provider";
import { createWrapper, type WrapperOptions } from "./editor-test-harness";
import { useRenameEntity } from "./use-rename-entity";

import type { EditorActions } from "../state/editor-context";

afterEach(cleanup);

const placeOf = (id: string) => ({
  id,
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
});

const scenarioOf = (id: string, parameterIds: string[]) => ({
  id,
  scenarioParameters: parameterIds.map((parameterId) => ({
    id: parameterId,
    type: "integer" as const,
    default: 1,
  })),
  parameterOverrides: {},
  initialState: { type: "per_place" as const, content: {} },
});

/**
 * A root net with one entity of most kinds, and two components. The id
 * `population` is a parameter of both scenarios, and `arrival_rate` is a
 * parameter of the net.
 */
const sdcpn: SDCPN = {
  places: [placeOf("Queue"), placeOf("Served")],
  transitions: [
    {
      id: "Serve",
      inputArcs: [{ placeId: "Queue", weight: 1, type: "standard" }],
      outputArcs: [{ placeId: "Served", weight: 1 }],
      lambdaType: "predicate",
      lambdaCode: "",
      transitionKernelCode: "",
      x: 0,
      y: 0,
    },
  ],
  types: [
    {
      id: "Customer",
      iconSlug: "circle",
      displayColor: "#3366ff",
      elements: [
        { id: "wait_time", type: "real" },
        { id: "priority", type: "integer" },
      ],
    },
  ],
  differentialEquations: [],
  parameters: [
    {
      id: "arrival_rate",
      name: "Arrival rate",
      type: "real",
      defaultValue: "1",
    },
  ],
  metrics: [{ id: "throughput", code: "return 0;" }],
  scenarios: [
    scenarioOf("baseline", ["population", "horizon"]),
    scenarioOf("seasonal_flu", ["population"]),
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
    {
      id: "Depot",
      places: [],
      transitions: [],
      types: [],
      differentialEquations: [],
      parameters: [],
    },
  ],
};

const selectionOf = (...items: SelectionItem[]): SelectionMap =>
  new Map(items.map((item) => [item.id, item]));

/**
 * The hook over `sdcpn`, with a selection that its `setSelection` changes
 * and a record of the nets it opens.
 */
const setup = (options: WrapperOptions & { selection?: SelectionMap } = {}) => {
  let selection = options.selection ?? selectionOf();
  const setSelection = vi.fn<EditorActions["setSelection"]>((next) => {
    selection = typeof next === "function" ? next(selection) : next;
  });
  const setActiveComponentId = vi.fn<(componentId: string | null) => void>();
  const { Wrapper, instance } = createWrapper({
    sdcpn,
    setSelection,
    setActiveComponentId,
    ...options,
  });
  const sent = vi.spyOn(instance.mutations, "renameEntity");
  const { result } = renderHook(useRenameEntity, { wrapper: Wrapper });
  type Rename = Parameters<typeof result.current.rename>[0];
  return {
    instance,
    sent,
    setSelection,
    setActiveComponentId,
    selection: () => selection,
    validate: (entity: Omit<Rename, "to">, draft: string) =>
      result.current.validate(entity, draft),
    effects: (entity: Omit<Rename, "to">, draft: string) =>
      result.current.effects(entity, draft),
    rename: (input: Rename) => {
      let renamed: boolean | undefined;
      act(() => {
        renamed = result.current.rename(input);
      });
      return renamed;
    },
  };
};

const taken = (id: string) => ({
  valid: false,
  error: `The ID \`${id}\` is taken. Every ID is unique.`,
});

describe("useRenameEntity validate", () => {
  test("refuses an id in the wrong case for its kind", () => {
    const { validate } = setup();

    expect(validate({ kind: "place", id: "Queue" }, "waiting_line")).toEqual({
      valid: false,
      error: expect.stringContaining("PascalCase") as string,
    });
    expect(
      validate({ kind: "parameter", id: "arrival_rate" }, "ArrivalRate"),
    ).toEqual({
      valid: false,
      error: expect.stringContaining("snake_case") as string,
    });
  });

  test("refuses an id another entity of the net has, of whichever kind", () => {
    const { validate } = setup();

    expect(validate({ kind: "place", id: "Queue" }, "Served")).toEqual(
      taken("Served"),
    );
    // A transition of the net has it.
    expect(validate({ kind: "place", id: "Queue" }, "Serve")).toEqual(
      taken("Serve"),
    );
    // A scenario of the document has it, and shares the root net's ids.
    expect(
      validate({ kind: "parameter", id: "arrival_rate" }, "baseline"),
    ).toEqual(taken("baseline"));
  });

  test("accepts the id the entity has, and one that is free", () => {
    const { validate } = setup();

    expect(validate({ kind: "place", id: "Queue" }, "Queue")).toEqual({
      valid: true,
      id: "Queue",
    });
    expect(validate({ kind: "place", id: "Queue" }, "  Line ")).toEqual({
      valid: true,
      id: "Line",
    });
  });

  test("tells two ids apart by their case", () => {
    const { validate } = setup();

    expect(
      validate({ kind: "parameter", id: "arrival_rate" }, "queue"),
    ).toEqual({ valid: true, id: "queue" });
  });

  test("compares an entity of a net with the net that is open", () => {
    const inComponent = setup({ activeComponentId: "PackingLine" });
    // The root net has a place `Queue`; the component has none.
    expect(
      inComponent.validate({ kind: "place", id: "Buffer" }, "Queue"),
    ).toEqual({ valid: true, id: "Queue" });

    const inRoot = setup();
    expect(inRoot.validate({ kind: "place", id: "Queue" }, "Buffer")).toEqual({
      valid: true,
      id: "Buffer",
    });
  });

  test("compares a token attribute with the attributes of its type", () => {
    const { validate } = setup();
    const attribute = {
      kind: "typeElement",
      id: "wait_time",
      ownerId: "Customer",
    } as const;

    expect(validate(attribute, "priority")).toEqual(taken("priority"));
    // A parameter of the net has it, which an attribute does not compete with.
    expect(validate(attribute, "arrival_rate")).toEqual({
      valid: true,
      id: "arrival_rate",
    });
  });

  test("compares a scenario parameter with the parameters of its scenario", () => {
    const { validate } = setup();

    expect(
      validate(
        { kind: "scenarioParameter", id: "population", ownerId: "baseline" },
        "horizon",
      ),
    ).toEqual(taken("horizon"));
    // The other scenario has no `horizon`.
    expect(
      validate(
        {
          kind: "scenarioParameter",
          id: "population",
          ownerId: "seasonal_flu",
        },
        "horizon",
      ),
    ).toEqual({ valid: true, id: "horizon" });
    // An id the net uses is free in a scenario.
    expect(
      validate(
        { kind: "scenarioParameter", id: "population", ownerId: "baseline" },
        "arrival_rate",
      ),
    ).toEqual({ valid: true, id: "arrival_rate" });
  });

  test("compares a component with the components of the document, whichever net is open", () => {
    const { validate } = setup({ activeComponentId: "PackingLine" });
    const component = { kind: "component", id: "PackingLine" } as const;

    expect(validate(component, "Depot")).toEqual(taken("Depot"));
    // A place of the root net has it, which a component does not compete with.
    expect(validate(component, "Queue")).toEqual({ valid: true, id: "Queue" });
  });
});

describe("useRenameEntity effects", () => {
  test("counts the arcs that name a place", () => {
    const { effects, sent } = setup();

    expect(effects({ kind: "place", id: "Queue" }, "Line")).toMatchObject({
      arcs: 1,
      references: 0,
      code: 0,
      unrewritten: [],
    });
    // Asking changes nothing.
    expect(sent).not.toHaveBeenCalled();
  });

  test("counts the pieces of code that read a parameter", () => {
    const [serve] = sdcpn.transitions;
    const { effects } = setup({
      sdcpn: {
        ...sdcpn,
        transitions: [
          { ...serve!, lambdaCode: "return parameters.arrival_rate > 0;" },
        ],
        metrics: [
          { id: "throughput", code: "return parameters.arrival_rate;" },
        ],
      },
    });

    expect(
      effects({ kind: "parameter", id: "arrival_rate" }, "service_rate"),
    ).toMatchObject({ arcs: 0, code: 2 });
  });

  test("answers nothing for a draft the entity cannot take, or the id it has", () => {
    const { effects } = setup();

    expect(effects({ kind: "place", id: "Queue" }, "waiting line")).toBeNull();
    expect(effects({ kind: "place", id: "Queue" }, "Served")).toBeNull();
    expect(effects({ kind: "place", id: "Queue" }, " Queue ")).toBeNull();
  });

  test("looks in the net that is open, and in the document for what belongs to it", () => {
    const inComponent = setup({ activeComponentId: "PackingLine" });

    // The root net's arc to `Queue` is no arc of the component.
    expect(
      inComponent.effects({ kind: "place", id: "Buffer" }, "Queue"),
    ).toMatchObject({ arcs: 0 });
    expect(
      inComponent.effects({ kind: "metric", id: "throughput" }, "output"),
    ).toMatchObject({ arcs: 0, code: 0 });
  });
});

describe("useRenameEntity rename", () => {
  test("renames the entity and what refers to it", () => {
    const { instance, rename } = setup();

    expect(rename({ kind: "place", id: "Queue", to: "Line" })).toBe(true);

    const document = instance.definition.get();
    expect(document.places.map(({ id }) => id)).toEqual(["Line", "Served"]);
    expect(document.transitions[0]?.inputArcs[0]?.placeId).toBe("Line");
  });

  test("lists the selected entity under its new id, in its place", () => {
    const { rename, selection } = setup({
      selection: selectionOf(
        { type: "transition", id: "Serve" },
        { type: "place", id: "Queue" },
        { type: "place", id: "Served" },
      ),
    });

    rename({ kind: "place", id: "Queue", to: "Line" });

    expect([...selection()]).toEqual([
      ["Serve", { type: "transition", id: "Serve" }],
      ["Line", { type: "place", id: "Line" }],
      ["Served", { type: "place", id: "Served" }],
    ]);
  });

  test("leaves a selection that does not hold the entity as it is", () => {
    const initial = selectionOf({ type: "place", id: "Served" });
    const { rename, selection } = setup({ selection: initial });

    rename({ kind: "place", id: "Queue", to: "Line" });

    expect(selection()).toBe(initial);
  });

  test("renames a token attribute in its type and a scenario parameter in its scenario", () => {
    const { instance, rename } = setup();

    expect(
      rename({
        kind: "typeElement",
        id: "wait_time",
        to: "waiting",
        ownerId: "Customer",
      }),
    ).toBe(true);
    expect(
      rename({
        kind: "scenarioParameter",
        id: "population",
        to: "size",
        ownerId: "baseline",
      }),
    ).toBe(true);

    const document = instance.definition.get();
    expect(document.types[0]?.elements.map(({ id }) => id)).toEqual([
      "waiting",
      "priority",
    ]);
    expect(
      document.scenarios?.map((scenario) =>
        scenario.scenarioParameters.map(({ id }) => id),
      ),
    ).toEqual([["size", "horizon"], ["population"]]);
  });

  test("keeps the open component open under its new id", () => {
    const { instance, rename, setActiveComponentId, setSelection } = setup({
      activeComponentId: "PackingLine",
    });

    expect(
      rename({ kind: "component", id: "PackingLine", to: "Packing" }),
    ).toBe(true);

    expect(instance.definition.get().components?.[0]?.id).toBe("Packing");
    expect(setActiveComponentId).toHaveBeenCalledExactlyOnceWith("Packing");
    expect(setSelection).not.toHaveBeenCalled();
  });

  test("opens no net for a rename of a component that is not open", () => {
    const { instance, rename, setActiveComponentId } = setup({
      activeComponentId: "Depot",
    });

    expect(
      rename({ kind: "component", id: "PackingLine", to: "Packing" }),
    ).toBe(true);

    expect(instance.definition.get().components?.[0]?.id).toBe("Packing");
    expect(setActiveComponentId).not.toHaveBeenCalled();
  });

  test("sends nothing for the id the entity has", () => {
    const { rename, sent, setSelection } = setup({
      selection: selectionOf({ type: "place", id: "Queue" }),
    });

    expect(rename({ kind: "place", id: "Queue", to: "Queue" })).toBe(false);

    expect(sent).not.toHaveBeenCalled();
    expect(setSelection).not.toHaveBeenCalled();
  });

  test.each([
    { readonly: true },
    { globalMode: "simulate" },
    { simulationState: "Running" },
    { rules: { edit: "compose" } },
  ] satisfies WrapperOptions[])(
    "changes nothing when the rename is refused: %j",
    (options) => {
      const initial = selectionOf({ type: "place", id: "Buffer" });
      const { instance, rename, sent, selection, setActiveComponentId } = setup(
        {
          ...options,
          activeComponentId: "PackingLine",
          selection: initial,
        },
      );

      expect(rename({ kind: "place", id: "Buffer", to: "Store" })).toBe(false);
      expect(
        rename({ kind: "component", id: "PackingLine", to: "Packing" }),
      ).toBe(false);

      expect(sent).not.toHaveBeenCalled();
      expect(instance.definition.get()).toEqual(sdcpn);
      expect(selection()).toBe(initial);
      expect(setActiveComponentId).not.toHaveBeenCalled();
    },
  );
});

/** What the editor shows, read below the providers the editor mounts. */
type Shown = {
  rename: ReturnType<typeof useRenameEntity>["rename"];
  activeComponentId: string | null;
  placeIds: string[];
  selectedIds: string[];
};

const Probe = ({ onRender }: { onRender: (shown: Shown) => void }) => {
  const { rename } = useRenameEntity();
  const { activeComponentId, activeNet } = use(ActiveNetContext);
  const selection = useEditorState((editor) => editor.selection);
  onRender({
    rename,
    activeComponentId,
    placeIds: activeNet.places.map(({ id }) => id),
    selectedIds: [...selection.keys()],
  });
  return null;
};

const netManagement = {
  title: "Test",
  existingNets: [],
  createNewNet: () => {},
  loadPetriNet: () => {},
};

/**
 * A host that owns the location and applies a navigation on a later tick, as
 * one that keeps it in a router does.
 */
const HostThatAppliesLater = ({
  location,
  children,
}: {
  location: Partial<PetrinautNavigationState>;
  children: ReactNode;
}) => {
  const [state, setState] = useState<PetrinautNavigationState>({
    ...defaultPetrinautNavigationState,
    ...location,
  });
  const controller: PetrinautNavigationController = {
    state,
    onNavigate: (update) => {
      setTimeout(() => setState(update), 0);
    },
  };
  return (
    <PetrinautNavigationProvider controller={controller}>
      {children}
    </PetrinautNavigationProvider>
  );
};

/** Lets a host that applies later apply, and the effects that follow run. */
const settle = async () => {
  for (let turn = 0; turn < 3; turn++) {
    await act(async () => {
      await new Promise((resolve) => {
        setTimeout(resolve, 0);
      });
    });
  }
};

type Host = "applies at once" | "applies on a later tick";

/**
 * The hook under the document, the location, the open net and the editor
 * state as the editor mounts them, so what follows a rename is what a user
 * sees: the effects that drop a stale selection and a stale component run.
 */
const renderInEditor = (
  host: Host,
  location: { componentId?: string; selection?: SelectionItem[] } = {},
) => {
  const instance: Petrinaut = createPetrinaut({
    document: createJsonDocHandle({ initial: structuredClone(sdcpn) }),
  });
  let shown: Shown | undefined;
  const editor = (
    <ActiveNetProvider>
      <EditorProvider>
        <Probe
          onRender={(next) => {
            shown = next;
          }}
        />
      </EditorProvider>
    </ActiveNetProvider>
  );
  render(
    <PetrinautDocumentProvider
      instance={instance}
      netManagement={netManagement}
    >
      {host === "applies at once" ? (
        <PetrinautNavigationProvider initialState={location}>
          {editor}
        </PetrinautNavigationProvider>
      ) : (
        <HostThatAppliesLater location={location}>
          {editor}
        </HostThatAppliesLater>
      )}
    </PetrinautDocumentProvider>,
  );
  return { instance, shown: () => shown! };
};

describe.each(["applies at once", "applies on a later tick"] satisfies Host[])(
  "useRenameEntity in an editor whose host %s",
  (host) => {
    test("keeps the renamed entity selected", async () => {
      const { shown } = renderInEditor(host, {
        selection: [
          { type: "place", id: "Queue" },
          { type: "place", id: "Served" },
        ],
      });
      expect(shown().selectedIds).toEqual(["Queue", "Served"]);

      act(() => {
        shown().rename({ kind: "place", id: "Queue", to: "Line" });
      });
      await settle();

      expect(shown().placeIds).toEqual(["Line", "Served"]);
      expect(shown().selectedIds).toEqual(["Line", "Served"]);
    });

    test("keeps the renamed component open", async () => {
      const { shown } = renderInEditor(host, { componentId: "PackingLine" });
      expect(shown().activeComponentId).toBe("PackingLine");

      act(() => {
        shown().rename({ kind: "component", id: "PackingLine", to: "Packing" });
      });
      await settle();

      expect(shown().activeComponentId).toBe("Packing");
      expect(shown().placeIds).toEqual(["Buffer"]);
    });
  },
);
