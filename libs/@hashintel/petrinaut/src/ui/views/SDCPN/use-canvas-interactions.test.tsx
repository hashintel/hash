/** @vitest-environment jsdom */
import { cleanup, renderHook } from "@testing-library/react";
import { use, type ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { fusionKey, resolveLibrary } from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../../../react/document/active-net-context";
import { CompositionContext } from "../../../react/document/composition-context";
import { PetrinautInstanceContext } from "../../../react/document/instance-context";
import { SDCPNContext } from "../../../react/document/sdcpn-context";
import { NotificationsContext } from "../../../react/notifications/context";
import { EditorContext } from "../../../react/state/editor-context";
import { logisticsLibrary } from "../../stories/libraries-story-fixtures";
import { CanvasPointerContext, createCanvasPointer } from "./canvas-pointer";
import { fusionLinks } from "./fusion-links";
import { useCanvasInteractions } from "./use-canvas-interactions";

import type { ActiveNetDefinition } from "../../../react/document/active-net-context";
import type {
  CanvasConnection,
  CanvasLinkRewire,
} from "./use-canvas-interactions";
import type {
  Fusion,
  FusionMember,
  Petrinaut,
  PetrinautRules,
  SelectionMap,
} from "@hashintel/petrinaut-core";

afterEach(cleanup);

const place = (placeId: string): FusionMember => ({ kind: "place", placeId });
const port = (
  componentInstanceId: string,
  portPlaceId = "In",
): FusionMember => ({
  kind: "componentPort",
  componentInstanceId,
  portPlaceId,
});

/**
 * Buffer is fused with the port of M1; Store, T and M2 stand alone, and so
 * does Stage, a place with the id of the component the editor is adding.
 */
const belt: Fusion = {
  members: [place("Buffer"), port("M1")],
};
/** What selects the belt: a fusion has no id. */
const beltKey = fusionKey(belt);
const itemTypes: Record<string, "place" | "transition" | "componentInstance"> =
  {
    Buffer: "place",
    Store: "place",
    Stage: "place",
    T: "transition",
    M1: "componentInstance",
    M2: "componentInstance",
  };
const [beltLink] = fusionLinks(belt);

const idsOf = (type: string) =>
  Object.entries(itemTypes)
    .filter(([, itemType]) => itemType === type)
    .map(([id]) => ({ id }));
const net = {
  places: idsOf("place"),
  transitions: idsOf("transition"),
  componentInstances: idsOf("componentInstance"),
  fusions: [belt],
} as unknown as ActiveNetDefinition;

const connection = (
  sourceId: string,
  sourcePortId: string | null,
  targetId: string,
  targetPortId: string | null,
): CanvasConnection => ({ sourceId, sourcePortId, targetId, targetPortId });

const mutations = {
  addPlace: vi.fn(),
  addTransition: vi.fn(),
  addComponentInstance: vi.fn(),
  addFusion: vi.fn(),
  removeFusion: vi.fn(),
  replaceFusionMember: vi.fn(),
};
/** The end of the belt at M1's port, dropped on a node or on nothing. */
const dropPortEnd = (
  nodeId?: string,
  portId: string | null = null,
): CanvasLinkRewire => ({
  from: { nodeId: "M1", portId: "In" },
  onto: nodeId === undefined ? null : { nodeId, portId },
});
const addNotification = vi.fn();
const setEditionMode = vi.fn();
const editor: {
  selection: SelectionMap;
  rules: PetrinautRules;
  /** What the host's rules answer a mutation with. */
  refusal: string | null;
} = {
  selection: new Map(),
  rules: {},
  refusal: null,
};
const libraries = new Map([
  [logisticsLibrary.id, resolveLibrary(logisticsLibrary.id, logisticsLibrary)],
]);

beforeEach(() => {
  vi.clearAllMocks();
  editor.selection = new Map([[beltKey, { type: "fusion", id: beltKey }]]);
  editor.rules = {};
  editor.refusal = null;
});

const Wrapper = ({ children }: { children: ReactNode }) => (
  <PetrinautInstanceContext
    value={
      {
        mutations,
        mutationRefusal: () => editor.refusal,
      } as unknown as Petrinaut
    }
  >
    <SDCPNContext
      value={{
        ...use(SDCPNContext),
        petriNetDefinition: {
          ...use(SDCPNContext).petriNetDefinition,
          ...net,
        },
        readonly: false,
      }}
    >
      <ActiveNetContext
        value={{
          ...use(ActiveNetContext),
          activeNet: { ...use(ActiveNetContext).activeNet, ...net },
        }}
      >
        <NotificationsContext
          value={{ ...use(NotificationsContext), addNotification }}
        >
          <CompositionContext
            value={{
              ...use(CompositionContext),
              libraries,
              rules: editor.rules,
            }}
          >
            <EditorContext
              value={{
                ...use(EditorContext),
                editionMode: "add-component",
                componentToAdd: { id: "Stage" },
                setEditionMode,
                setSelection: (next) => {
                  editor.selection =
                    typeof next === "function" ? next(editor.selection) : next;
                },
                selectItem: (item) => {
                  editor.selection = new Map([[item.id, item]]);
                },
              }}
            >
              {children}
            </EditorContext>
          </CompositionContext>
        </NotificationsContext>
      </ActiveNetContext>
    </SDCPNContext>
  </PetrinautInstanceContext>
);

const renderInteractions = () => {
  const pointer = createCanvasPointer();
  const WithPointer = ({ children }: { children: ReactNode }) => (
    <CanvasPointerContext value={pointer}>
      <Wrapper>{children}</Wrapper>
    </CanvasPointerContext>
  );
  return {
    interactions: renderHook(() => useCanvasInteractions(), {
      wrapper: WithPointer,
    }).result.current,
    selectedIds: () => [...editor.selection.keys()],
    hoveredId: () => pointer.hoveredId.get(),
  };
};

const free = { pressed: false, connecting: false };
const pressed = { pressed: true, connecting: false };
const connecting = { pressed: true, connecting: true };

describe("the hover of what the pointer comes onto", () => {
  it("is the item, with no button down", () => {
    const { interactions, hoveredId } = renderInteractions();

    interactions.enter("Store", free);
    expect(hoveredId()).toBe("Store");

    interactions.clearHover();
    expect(hoveredId()).toBeNull();
  });

  it("waits for the release while a button is down", () => {
    const { interactions, hoveredId } = renderInteractions();

    // What a pan reports as it carries a node, then an arc, under the pointer.
    interactions.enter("Store", pressed);
    interactions.clearHover();
    interactions.enter("T", pressed);
    expect(hoveredId()).toBeNull();

    interactions.releasePointer();
    expect(hoveredId()).toBe("T");
  });

  it("is nothing after a release on the empty canvas", () => {
    const { interactions, hoveredId } = renderInteractions();

    interactions.enter("Store", pressed);
    interactions.clearHover();
    interactions.releasePointer();

    expect(hoveredId()).toBeNull();
  });

  it("leaves an item hovered before the press as it is at the release", () => {
    const { interactions, hoveredId } = renderInteractions();

    interactions.enter("Store", free);
    interactions.releasePointer();

    expect(hoveredId()).toBe("Store");
  });

  it("forgets the item that waited once another one is hovered", () => {
    const { interactions, hoveredId } = renderInteractions();

    // A release the canvas did not hear, then the pointer back on another item.
    interactions.enter("Store", pressed);
    interactions.enter("T", free);
    interactions.releasePointer();

    expect(hoveredId()).toBe("T");
  });

  it("is the node a connection is drawn onto, at once", () => {
    const { interactions, hoveredId } = renderInteractions();

    interactions.enter("T", connecting);

    expect(hoveredId()).toBe("T");
  });

  it("stays the dragged node, whatever the drag carries it over", () => {
    const { interactions, hoveredId } = renderInteractions();

    // A drag starts with the button down and hovers its node at once.
    interactions.hover("Store");
    interactions.enter("T", pressed);

    expect(hoveredId()).toBe("Store");
  });
});

describe("useCanvasInteractions", () => {
  it("lets go of a selected fusion when its link is deselected for a node", () => {
    const { interactions, selectedIds } = renderInteractions();

    // What a click on M2 reports while the fusion is selected.
    interactions.applySelectionChanges([{ id: "M2", selected: true }]);
    interactions.applySelectionChanges([{ id: beltLink!.id, selected: false }]);

    expect(selectedIds()).toEqual(["M2"]);
  });

  it("never selects a fusion from a selection box", () => {
    const { interactions, selectedIds } = renderInteractions();

    interactions.applySelectionChanges([{ id: beltLink!.id, selected: false }]);
    interactions.applySelectionChanges([{ id: beltLink!.id, selected: true }]);

    expect(selectedIds()).toEqual([]);
  });

  it("fuses a place with a port and two ports, in either direction, and nothing else", () => {
    const { interactions } = renderInteractions();
    const valid = (...ends: Parameters<typeof connection>) =>
      interactions.isValidConnection(connection(...ends));

    expect(valid("Store", null, "M2", "In")).toBe(true);
    expect(valid("M2", "In", "Store", null)).toBe(true);
    expect(valid("M1", "Out", "M2", "In")).toBe(true);
    expect(valid("M2", "In", "M2", "Out")).toBe(true);
    expect(valid("M2", "In", "M2", "In")).toBe(false);
    expect(valid("Buffer", null, "Store", null)).toBe(false);
    // A place to a transition is an arc.
    expect(valid("Buffer", null, "T", null)).toBe(true);
  });

  it("connects by fusion alone in an editor that only composes", () => {
    editor.rules = { edit: "compose" };
    const { interactions } = renderInteractions();
    const valid = (...ends: Parameters<typeof connection>) =>
      interactions.isValidConnection(connection(...ends));

    expect(valid("M1", "Out", "M2", "In")).toBe(true);
    expect(valid("Store", null, "M2", "In")).toBe(true);
    // No arc is drawn, to a place or to a port.
    expect(valid("Buffer", null, "T", null)).toBe(false);
    expect(valid("T", null, "M2", "In")).toBe(false);
  });

  it("fuses a port with the place its other end is, into the fusion the place is in, and refuses a second place", () => {
    const { interactions, selectedIds } = renderInteractions();

    interactions.connect(connection("Buffer", null, "M2", "In"));
    expect(mutations.addFusion).toHaveBeenCalledExactlyOnceWith({
      members: [place("Buffer"), port("M2")],
      targetComponentId: null,
    });
    // The belt takes the port in and keeps its key.
    expect(selectedIds()).toEqual([beltKey]);

    interactions.connect(connection("Store", null, "M1", "In"));
    expect(addNotification).toHaveBeenCalledOnce();
    expect(mutations.addFusion).toHaveBeenCalledOnce();
  });

  it("starts a fusion between two ends that are in none, and selects it by its key", () => {
    const { interactions, selectedIds } = renderInteractions();

    interactions.connect(connection("Store", null, "M2", "In"));

    const members = [place("Store"), port("M2")];
    expect(mutations.addFusion).toHaveBeenCalledExactlyOnceWith({
      members,
      targetComponentId: null,
    });
    expect(selectedIds()).toEqual([fusionKey({ members })]);
  });

  it("gives a place and a transition dropped on the canvas the first id of their kind", () => {
    const { interactions, selectedIds } = renderInteractions();

    interactions.dropNode("place", { x: 0, y: 0 });
    expect(mutations.addPlace).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: "Place1" }),
    );
    expect(selectedIds()).toEqual(["Place1"]);

    interactions.dropNode("transition", { x: 0, y: 0 });
    expect(mutations.addTransition).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: "Transition1" }),
    );
    expect(selectedIds()).toEqual(["Transition1"]);
  });

  it("offers a link's end to a port or place outside its fusion, and to nothing else", () => {
    const { interactions } = renderInteractions();

    expect(interactions.canRewireLink(dropPortEnd("M2", "In"))).toBe(true);
    expect(interactions.canRewireLink(dropPortEnd())).toBe(true);
    // A transition, the bare card and the fusion's own members take no end.
    expect(interactions.canRewireLink(dropPortEnd("T"))).toBe(false);
    expect(interactions.canRewireLink(dropPortEnd("M2"))).toBe(false);
    expect(interactions.canRewireLink(dropPortEnd("Buffer"))).toBe(false);
    // An end that is in no fusion has nothing to move.
    expect(
      interactions.canRewireLink({
        from: { nodeId: "M2", portId: "In" },
        onto: { nodeId: "Store", portId: null },
      }),
    ).toBe(false);
  });

  it("moves the fusion to where an end of its link is dropped", () => {
    const { interactions, selectedIds } = renderInteractions();

    interactions.rewireLink(dropPortEnd("M2", "In"));
    expect(mutations.replaceFusionMember).toHaveBeenCalledWith(
      expect.objectContaining({
        member: port("M1"),
        replacement: port("M2"),
      }),
    );
    expect(selectedIds()).toEqual([beltKey]);

    // The other end is the place: it gives way to another place.
    interactions.rewireLink({
      ...dropPortEnd("Store"),
      from: { nodeId: "Buffer", portId: null },
    });
    expect(mutations.replaceFusionMember).toHaveBeenLastCalledWith(
      expect.objectContaining({
        member: place("Buffer"),
        replacement: place("Store"),
      }),
    );
    // The first member gave way, so the fusion is selected under its new key.
    expect(selectedIds()).toEqual([
      fusionKey({ members: [place("Store"), port("M1")] }),
    ]);
  });

  it("takes a member out when its end is dropped on the empty canvas, and refuses a second place", () => {
    const { interactions } = renderInteractions();

    interactions.rewireLink(dropPortEnd());
    expect(mutations.removeFusion).toHaveBeenCalledWith(
      expect.objectContaining({ members: [port("M1")] }),
    );

    interactions.rewireLink(dropPortEnd("Store"));
    expect(addNotification).toHaveBeenCalledOnce();
    expect(mutations.replaceFusionMember).not.toHaveBeenCalled();
  });

  it("places an instance of the component dropped on the canvas, with its id after the component's", () => {
    const { interactions } = renderInteractions();

    interactions.dropComponent(
      { from: logisticsLibrary.id, id: "Conveyor" },
      { x: 40, y: 60 },
    );
    interactions.dropComponent({ id: "Stage" }, { x: 0, y: 0 });

    expect(mutations.addComponentInstance).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        id: "Conveyor",
        component: { from: logisticsLibrary.id, id: "Conveyor" },
        parameterValues: {},
      }),
    );
    // A place of the net is `Stage` already: the instance takes a number.
    expect(mutations.addComponentInstance).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({ id: "Stage2", component: { id: "Stage" } }),
    );
  });

  it("selects the instance a click places and puts the tool down", () => {
    const { interactions, selectedIds } = renderInteractions();

    interactions.clickPane({ x: 40, y: 60 });

    const [[placed]] = mutations.addComponentInstance.mock.calls as [
      [{ id: string }],
    ];
    expect(selectedIds()).toEqual([placed.id]);
    expect(setEditionMode).toHaveBeenCalledExactlyOnceWith("cursor");
  });

  it("keeps the selection and the tool as they were when the host's rules refuse what a click or a drop would add", () => {
    editor.rules = { edit: "compose" };
    editor.refusal =
      "This editor only places and connects the components it is given.";
    const { interactions, selectedIds } = renderInteractions();

    interactions.clickPane({ x: 40, y: 60 });
    interactions.dropNode("place", { x: 0, y: 0 });
    interactions.connect(connection("Store", null, "M2", "In"));

    expect(mutations.addComponentInstance).not.toHaveBeenCalled();
    expect(mutations.addPlace).not.toHaveBeenCalled();
    expect(mutations.addFusion).not.toHaveBeenCalled();
    expect(addNotification).toHaveBeenCalledWith(
      expect.objectContaining({ id: "host-rules", message: editor.refusal }),
    );
    // Nothing was added: what was selected stays, and the tool stays armed.
    expect(selectedIds()).toEqual([beltKey]);
    expect(setEditionMode).not.toHaveBeenCalled();
  });
});
