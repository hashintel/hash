/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  createJsonDocHandle,
  createPetrinaut,
  type SDCPN,
} from "@hashintel/petrinaut-core";

import { ActiveNetProvider } from "../../../react/document/active-net-provider";
import { PetrinautNavigationProvider } from "../../../react/navigation/navigation-provider";
import { PetrinautDocumentProvider } from "../../../react/petrinaut-provider-layers";
import { useEditorState } from "../../../react/state/editor-context";
import { EditorProvider } from "../../../react/state/editor-provider";
import { NotebookView } from "./notebook-view";

// The list finds the selected cell by an escaped selector and scrolls to it:
// jsdom has neither `CSS.escape` nor `scrollIntoView`. No id of these tests
// holds a character to escape.
beforeEach(() => {
  vi.stubGlobal("CSS", { escape: (value: string) => value });
  Element.prototype.scrollIntoView = () => {};
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, "scrollIntoView");
});

const placeOf = (id: string) => ({
  id,
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
});

const sdcpn: SDCPN = {
  places: [placeOf("Queue"), placeOf("Served")],
  transitions: [],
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
};

const netManagement = {
  title: "Test",
  existingNets: [],
  createNewNet: () => {},
  loadPetriNet: () => {},
};

/** Reports the ids the editor has selected, on every render. */
const SelectionProbe = ({
  onRender,
}: {
  onRender: (selectedIds: string[]) => void;
}) => {
  onRender([...useEditorState((editor) => editor.selection).keys()]);
  return null;
};

/** The Definitions view over `sdcpn`, under the providers the editor mounts. */
const renderView = () => {
  const instance = createPetrinaut({
    document: createJsonDocHandle({ initial: structuredClone(sdcpn) }),
  });
  let selectedIds: string[] = [];
  const { container } = render(
    <PetrinautDocumentProvider
      instance={instance}
      netManagement={netManagement}
    >
      <PetrinautNavigationProvider initialState={{}}>
        <ActiveNetProvider>
          <EditorProvider>
            <SelectionProbe
              onRender={(next) => {
                selectedIds = next;
              }}
            />
            <NotebookView />
          </EditorProvider>
        </ActiveNetProvider>
      </PetrinautNavigationProvider>
    </PetrinautDocumentProvider>,
  );
  const cellOf = (id: string) => {
    const cell = container.querySelector<HTMLElement>(`[data-cell-id="${id}"]`);
    if (cell === null) {
      throw new Error(`The view should list a cell for ${id}`);
    }
    return cell;
  };
  return {
    instance,
    selectedIds: () => selectedIds,
    cellOf,
    rowOf: (id: string) =>
      cellOf(id).querySelector<HTMLElement>("[data-cell-row]")!,
    /** Opens the cell and answers the input its body labels `label`. */
    openField: (id: string, label: string) => {
      fireEvent.click(within(cellOf(id)).getByLabelText("Expand cell"));
      return within(cellOf(id)).getByLabelText<HTMLInputElement>(label);
    },
  };
};

const leaveWith = (input: HTMLInputElement, draft: string) => {
  fireEvent.change(input, { target: { value: draft } });
  fireEvent.blur(input);
};

describe("NotebookView", () => {
  it("calls a cell by the id of its entity, and a parameter by its name beside its id", () => {
    const { rowOf } = renderView();

    expect(rowOf("Queue").textContent).toContain("Queue");
    expect(rowOf("Customer").textContent).toContain(
      "wait_time: real, priority: integer",
    );
    expect(rowOf("arrival_rate").textContent).toContain("Arrival rate");
    expect(rowOf("arrival_rate").textContent).toContain(
      "arrival_rate = 1 (real)",
    );
  });

  it("renames an entity from the ID field of its cell, which stays open under the new id", () => {
    const { instance, cellOf, openField } = renderView();

    leaveWith(openField("Queue", "Place ID"), " Line ");

    expect(instance.definition.get().places.map(({ id }) => id)).toEqual([
      "Line",
      "Served",
    ]);
    expect(
      within(cellOf("Line")).getByLabelText<HTMLInputElement>("Place ID").value,
    ).toBe("Line");
    expect(within(cellOf("Line")).getByLabelText("Collapse cell")).toBeTruthy();
  });

  it("keeps the cell selected and its ID line focused when Enter renames it", () => {
    const { cellOf, rowOf, openField, selectedIds } = renderView();
    const input = openField("Queue", "Place ID");
    fireEvent.click(rowOf("Queue"));
    expect(selectedIds()).toEqual(["Queue"]);

    input.focus();
    fireEvent.change(input, { target: { value: "Line" } });
    fireEvent.keyDown(input, { key: "Enter" });

    expect(selectedIds()).toEqual(["Line"]);
    const line = cellOf("Line").querySelector<HTMLElement>(
      '[data-cell-part="Line id"]',
    );
    expect(line).not.toBeNull();
    expect(document.activeElement).toBe(line);
    expect(line?.tabIndex).toBe(0);
  });

  it("keeps a draft that is no id of the kind, and says why", () => {
    const { instance, cellOf, openField } = renderView();
    const input = openField("Queue", "Place ID");

    leaveWith(input, "waiting line");

    expect(instance.definition.get().places[0]?.id).toBe("Queue");
    expect(input.value).toBe("waiting line");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(within(cellOf("Queue")).getByRole("alert").textContent).toContain(
      "PascalCase",
    );

    fireEvent.keyDown(input, { key: "Escape" });

    expect(input.value).toBe("Queue");
    expect(within(cellOf("Queue")).queryByRole("alert")).toBeNull();
  });

  it("refuses an id another entity of the net has", () => {
    const { instance, cellOf, openField } = renderView();

    leaveWith(openField("Queue", "Place ID"), "Served");

    expect(instance.definition.get().places[0]?.id).toBe("Queue");
    expect(within(cellOf("Queue")).getByRole("alert").textContent).toBe(
      "The ID `Served` is taken. Every ID is unique.",
    );
  });

  it("renames a field of a token type in place", () => {
    const { instance, cellOf } = renderView();
    fireEvent.click(within(cellOf("Customer")).getByLabelText("Expand cell"));
    const [waitTime] = within(
      cellOf("Customer"),
    ).getAllByLabelText<HTMLInputElement>("Field ID");

    leaveWith(waitTime!, "waiting");

    expect(
      instance.definition.get().types[0]?.elements.map(({ id }) => id),
    ).toEqual(["waiting", "priority"]);
    expect(
      within(cellOf("Customer"))
        .getAllByLabelText<HTMLInputElement>("Field ID")
        .map(({ value }) => value),
    ).toEqual(["waiting", "priority"]);
  });

  it("edits a parameter's name and its id apart", () => {
    const { instance, cellOf, rowOf, openField } = renderView();

    leaveWith(openField("arrival_rate", "Parameter ID"), "arrivals");
    leaveWith(
      within(cellOf("arrivals")).getByLabelText<HTMLInputElement>(
        "Parameter name",
      ),
      "Arrivals per hour",
    );

    expect(instance.definition.get().parameters).toEqual([
      {
        id: "arrivals",
        name: "Arrivals per hour",
        type: "real",
        defaultValue: "1",
      },
    ]);
    expect(rowOf("arrivals").textContent).toContain("Arrivals per hour");
    expect(rowOf("arrivals").textContent).toContain("arrivals = 1 (real)");
  });
});
