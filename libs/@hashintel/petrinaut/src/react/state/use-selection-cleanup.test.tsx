/**
 * @vitest-environment jsdom
 */
import { act, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";

import {
  DEFAULT_PETRINAUT_EXTENSIONS,
  type Place,
  type SDCPN,
} from "@hashintel/petrinaut-core";

import {
  ActiveNetContext,
  type ActiveNetDefinition,
} from "../document/active-net-context";
import { SDCPNContext } from "../document/sdcpn-context";
import { createItemTypeLookup } from "../document/sdcpn-provider/item-type-lookup";
import { PetrinautNavigationProvider } from "../navigation/navigation-provider";
import { useEditorState } from "./editor-context";
import { EditorProvider } from "./editor-provider";
import { useSelectionCleanup } from "./use-selection-cleanup";

const placeOf = (id: string): Place => ({
  id,
  name: id,
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
});

const definition: SDCPN = {
  places: [placeOf("root-place")],
  transitions: [],
  types: [],
  parameters: [],
  differentialEquations: [],
  metrics: [{ id: "metric", name: "Backlog", code: "" }],
  constraints: [
    { id: "constraint", name: "ShortLine", expression: "Backlog < 20" },
  ],
};

/** The net of a component: it holds none of the root net's items. */
const componentNet: ActiveNetDefinition = {
  places: [placeOf("component-place")],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
  componentInstances: [],
  fusions: [],
};

const SelectionAfterCleanup = () => {
  useSelectionCleanup();
  const selection = useEditorState((editor) => editor.selection);
  return (
    <output aria-label="Selection">
      {Array.from(selection.keys()).join(" ")}
    </output>
  );
};

it("keeps a selected metric and constraint while a component is open, and drops what its net lacks", async () => {
  const view = render(
    <SDCPNContext
      value={{
        petriNetId: "net",
        petriNetDefinition: definition,
        readonly: false,
        extensions: DEFAULT_PETRINAUT_EXTENSIONS,
        getItemType: createItemTypeLookup(
          definition,
          DEFAULT_PETRINAUT_EXTENSIONS,
        ),
      }}
    >
      <ActiveNetContext
        value={{
          activeNet: componentNet,
          activeComponentId: "component",
          setActiveComponentId: () => {},
        }}
      >
        <PetrinautNavigationProvider
          initialState={{
            componentId: "component",
            selection: [
              { type: "place", id: "root-place" },
              { type: "metric", id: "metric" },
              { type: "constraint", id: "constraint" },
            ],
          }}
        >
          <EditorProvider>
            <SelectionAfterCleanup />
          </EditorProvider>
        </PetrinautNavigationProvider>
      </ActiveNetContext>
    </SDCPNContext>,
  );
  await act(async () => {});

  // The place is of the root net, which is not the open one. The metric and
  // the constraint belong to the document, so they stay.
  expect(screen.getByLabelText("Selection").textContent).toBe(
    "constraint metric",
  );
  view.unmount();
});
