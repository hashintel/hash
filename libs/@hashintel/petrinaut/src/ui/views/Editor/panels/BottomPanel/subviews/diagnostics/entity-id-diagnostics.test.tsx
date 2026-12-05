/**
 * @vitest-environment jsdom
 */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { checkEntityIds, type SDCPN } from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../../../../../../../react/document/active-net-context";
import {
  EditorContext,
  type EditorContextValue,
} from "../../../../../../../react/state/editor-context";
import { EntityIdDiagnostics } from "./entity-id-diagnostics";

const place = (id: string) => ({
  id,
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
});

/**
 * The root net holds a place and a transition that share an id, and a token
 * type with an attribute in the wrong case. The component holds a place in
 * the wrong case.
 */
const sdcpn: SDCPN = {
  places: [place("Queue")],
  transitions: [
    {
      id: "Queue",
      inputArcs: [],
      outputArcs: [],
      lambdaType: "predicate",
      lambdaCode: "",
      transitionKernelCode: "",
      x: 0,
      y: 0,
    },
  ],
  types: [
    {
      id: "Order",
      iconSlug: "circle",
      displayColor: "#808080",
      elements: [{ id: "Size", type: "real" }],
    },
  ],
  differentialEquations: [],
  parameters: [],
  components: [
    {
      id: "Stage",
      places: [place("stock")],
      transitions: [],
      types: [],
      differentialEquations: [],
      parameters: [],
    },
  ],
};

const renderProblems = (activeComponentId: string | null = null) => {
  const selectItem = vi.fn<EditorContextValue["selectItem"]>();
  render(
    <EditorContext value={{ selectItem } as unknown as EditorContextValue}>
      <ActiveNetContext
        value={{
          activeNet: {
            places: [],
            transitions: [],
            types: [],
            differentialEquations: [],
            parameters: [],
            componentInstances: [],
            fusions: [],
          },
          activeComponentId,
          setActiveComponentId: () => {},
        }}
      >
        <EntityIdDiagnostics problems={checkEntityIds(sdcpn)} />
      </ActiveNetContext>
    </EditorContext>,
  );
  return selectItem;
};

describe("EntityIdDiagnostics", () => {
  afterEach(cleanup);

  it("lists the message of every problem in a group titled IDs", () => {
    renderProblems();

    expect(screen.getByRole("button", { name: "IDs (4 errors)" })).toBeTruthy();
    expect(
      screen.getAllByRole("listitem").map((item) => item.textContent),
    ).toEqual(checkEntityIds(sdcpn).map(({ message }) => `•${message}`));
  });

  it("selects the entity of a problem in the open net", () => {
    const selectItem = renderProblems();

    fireEvent.click(
      screen.getByRole("button", { name: /Place `Queue` shares its ID/ }),
    );
    expect(selectItem).toHaveBeenLastCalledWith({ type: "place", id: "Queue" });
    fireEvent.click(
      screen.getByRole("button", { name: /Transition `Queue` shares its ID/ }),
    );
    expect(selectItem).toHaveBeenLastCalledWith({
      type: "transition",
      id: "Queue",
    });
  });

  it("offers nothing to click for an entity of another net, or one no selection names", () => {
    renderProblems();

    // The group's own heading, and the two entities of the root net.
    expect(screen.getAllByRole("button")).toHaveLength(3);
    expect(screen.getByText(/Place `stock` of component Stage/)).toBeTruthy();
    expect(screen.getByText(/Dimension `Size`/)).toBeTruthy();
  });

  it("selects an entity of a component once its net is the open one", () => {
    const selectItem = renderProblems("Stage");

    fireEvent.click(
      screen.getByRole("button", { name: /Place `stock` of component Stage/ }),
    );
    expect(selectItem).toHaveBeenCalledExactlyOnceWith({
      type: "place",
      id: "stock",
    });
    expect(
      screen.queryByRole("button", { name: /Place `Queue` shares its ID/ }),
    ).toBeNull();
  });

  it("folds its problems away", () => {
    renderProblems();

    fireEvent.click(screen.getByRole("button", { name: "IDs (4 errors)" }));
    expect(screen.queryAllByRole("listitem")).toEqual([]);
  });
});
