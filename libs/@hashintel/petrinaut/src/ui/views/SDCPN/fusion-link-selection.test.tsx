/** @vitest-environment jsdom */
import { act, cleanup, renderHook } from "@testing-library/react";
import { use, useState, type ReactNode } from "react";
import { afterEach, expect, it } from "vitest";

import {
  DEFAULT_PETRINAUT_EXTENSIONS,
  fusionKey,
} from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../../../react/document/active-net-context";
import { PetrinautInstanceContext } from "../../../react/document/instance-context";
import { SDCPNContext } from "../../../react/document/sdcpn-context";
import { ReadOnlyReasonProvider } from "../../../react/editing/read-only-reason-provider";
import {
  defaultPetrinautNavigationState,
  type PetrinautNavigationState,
} from "../../../react/navigation/navigation";
import { PetrinautNavigationProvider } from "../../../react/navigation/navigation-provider";
import { EditorContext } from "../../../react/state/editor-context";
import { EditorProvider } from "../../../react/state/editor-provider";
import { PanelPresenceProvider } from "../../../react/state/panel-presence-provider";
import { fusionLinks } from "./fusion-links";
import { useCanvasInteractions } from "./use-canvas-interactions";

import type {
  Fusion,
  FusionMember,
  Petrinaut,
} from "@hashintel/petrinaut-core";

afterEach(cleanup);

const port = (componentInstanceId: string): FusionMember => ({
  kind: "componentPort",
  componentInstanceId,
  portPlaceId: "In",
});

/** Three members, so the fusion draws two links. */
const belt: Fusion = {
  members: [{ kind: "place", placeId: "Buffer" }, port("M1"), port("M2")],
};
const beltKey = fusionKey(belt);
const links = fusionLinks(belt);

const itemTypes: Record<string, "place" | "componentInstance" | "fusion"> = {
  Buffer: "place",
  M1: "componentInstance",
  M2: "componentInstance",
  [beltKey]: "fusion",
};

const NavigationHost = ({ children }: { children: ReactNode }) => {
  const [state, setState] = useState<PetrinautNavigationState>(
    defaultPetrinautNavigationState,
  );
  return (
    <PetrinautNavigationProvider controller={{ state, onNavigate: setState }}>
      {children}
    </PetrinautNavigationProvider>
  );
};

/** The editor's own selection state around the hook, not a stand-in. */
const Wrapper = ({ children }: { children: ReactNode }) => {
  const activeNetContext = use(ActiveNetContext);
  return (
    <PetrinautInstanceContext value={{ mutations: {} } as unknown as Petrinaut}>
      <SDCPNContext
        value={{
          ...use(SDCPNContext),
          readonly: false,
          extensions: DEFAULT_PETRINAUT_EXTENSIONS,
          getItemType: (id) => itemTypes[id] ?? null,
        }}
      >
        <NavigationHost>
          <EditorProvider>
            <ReadOnlyReasonProvider>
              <PanelPresenceProvider>
                <ActiveNetContext
                  value={{
                    ...activeNetContext,
                    activeNet: {
                      ...activeNetContext.activeNet,
                      fusions: [belt],
                    },
                  }}
                >
                  {children}
                </ActiveNetContext>
              </PanelPresenceProvider>
            </ReadOnlyReasonProvider>
          </EditorProvider>
        </NavigationHost>
      </SDCPNContext>
    </PetrinautInstanceContext>
  );
};

it("keeps a fusion selected when one of its links is clicked again", async () => {
  const { result } = renderHook(
    () => ({
      interactions: useCanvasInteractions(),
      selection: use(EditorContext).selection,
    }),
    { wrapper: Wrapper },
  );
  const [firstLink, secondLink] = links;
  const click = async (deselected: string[]) =>
    // One click is two calls from React Flow: the edges it deselects, then
    // the edge that was clicked.
    act(async () => {
      result.current.interactions.applySelectionChanges(
        deselected.map((id) => ({ id, selected: false })),
      );
      result.current.interactions.selectLink({ type: "fusion", id: beltKey });
      await Promise.resolve();
    });

  await click([]);
  expect([...result.current.selection.keys()]).toEqual([beltKey]);

  // Both links are drawn selected, so clicking the first deselects the second.
  expect(firstLink).toBeDefined();
  await click([secondLink!.id]);
  expect([...result.current.selection.keys()]).toEqual([beltKey]);
});
