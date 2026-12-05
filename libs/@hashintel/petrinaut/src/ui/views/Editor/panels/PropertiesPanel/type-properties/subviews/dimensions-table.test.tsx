/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { use, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PetrinautInstanceContext } from "../../../../../../../react/document/instance-context";
import { SDCPNContext } from "../../../../../../../react/document/sdcpn-context";
import { ReadOnlyReasonContext } from "../../../../../../../react/editing/use-read-only-reason";
import { selectedRowCellStyle } from "../../../../../../spreadsheet-kit/form-table";
import { TypePropertiesContext } from "../context";
import { DimensionsTable } from "./dimensions-table";

import type {
  Color,
  Petrinaut,
  PetrinautMutations,
} from "@hashintel/petrinaut-core";

afterEach(cleanup);

const satellite: Color = {
  id: "Satellite",
  iconSlug: "circle",
  displayColor: "#3366ff",
  elements: [
    { id: "x", type: "real" },
    { id: "velocity", type: "real" },
  ],
};

type ElementMutations = Pick<
  PetrinautMutations,
  | "addTypeElement"
  | "updateTypeElement"
  | "removeTypeElement"
  | "moveTypeElement"
  | "renameEntity"
>;

/**
 * The table of an editable type, over an instance with these mutations and
 * a net that has the type.
 */
const Table = ({
  type,
  mutations,
  readOnly = false,
}: {
  type: Color;
  mutations: ElementMutations;
  readOnly?: boolean;
}) => {
  const sdcpnDefaults = use(SDCPNContext);
  return (
    <PetrinautInstanceContext
      value={{ mutations, mutationRefusal: () => null } as unknown as Petrinaut}
    >
      <SDCPNContext
        value={{
          ...sdcpnDefaults,
          petriNetDefinition: {
            ...sdcpnDefaults.petriNetDefinition,
            types: [type],
          },
        }}
      >
        <ReadOnlyReasonContext value={null}>
          <TypePropertiesContext value={{ type }}>
            <DimensionsTable readOnly={readOnly} />
          </TypePropertiesContext>
        </ReadOnlyReasonContext>
      </SDCPNContext>
    </PetrinautInstanceContext>
  );
};

/** Applies the element mutations to local state, the way the net does. */
const Harness = ({
  type: initialType = satellite,
  readOnly = false,
  onType,
  onRename,
}: {
  type?: Color;
  readOnly?: boolean;
  onType?: (type: Color) => void;
  onRename?: ElementMutations["renameEntity"];
}) => {
  const [type, setType] = useState(initialType);
  onType?.(type);

  const mutations: ElementMutations = {
    addTypeElement: ({ element }) =>
      setType((current) => ({
        ...current,
        elements: [...current.elements, element],
      })),
    updateTypeElement: ({ elementId, update }) =>
      setType((current) => ({
        ...current,
        elements: current.elements.map((element) =>
          element.id === elementId ? { ...element, ...update } : element,
        ),
      })),
    removeTypeElement: ({ elementId }) =>
      setType((current) => ({
        ...current,
        elements: current.elements.filter(
          (element) => element.id !== elementId,
        ),
      })),
    moveTypeElement: ({ elementId, toIndex }) =>
      setType((current) => {
        const elements = [...current.elements];
        const from = elements.findIndex((element) => element.id === elementId);
        const [moved] = elements.splice(from, 1);
        elements.splice(toIndex, 0, moved!);
        return { ...current, elements };
      }),
    renameEntity: (rename) => {
      onRename?.(rename);
      setType((current) => ({
        ...current,
        elements: current.elements.map((element) =>
          element.id === rename.id ? { ...element, id: rename.to } : element,
        ),
      }));
    },
  };

  return <Table type={type} mutations={mutations} readOnly={readOnly} />;
};

const idCell = (row: number) =>
  screen.getByRole("button", { name: `ID of dimension ${row}` });

const gutter = (row: number) =>
  screen.getByRole("button", { name: `Dimension ${row} actions` });

const listedIds = () =>
  screen
    .getAllByRole("button", { name: /^ID of dimension/ })
    .map((cell) => cell.textContent);

const idsOf = (type: Color | undefined) =>
  type?.elements.map((element) => element.id);

/** Opens the id editor with a keyboard click and types a new id. */
const typeId = (row: number, text: string) => {
  fireEvent.click(idCell(row));
  const input = screen.getByRole("textbox", {
    name: `ID of dimension ${row}`,
  });
  fireEvent.change(input, { target: { value: text } });
  return input;
};

describe("Dimensions table", () => {
  it("lists the dimensions in order", () => {
    render(<Harness />);
    expect(listedIds()).toEqual(["x", "velocity"]);
  });

  it("adds a dimension from the trailing line and opens its id", () => {
    let latest: Color | undefined;
    render(
      <Harness
        onType={(type) => {
          latest = type;
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Add a dimension" }));
    expect(latest?.elements.at(-1)).toEqual({
      id: "dimension_1",
      type: "real",
    });
    const input = screen.getByRole<HTMLInputElement>("textbox", {
      name: "ID of dimension 3",
    });
    fireEvent.change(input, { target: { value: "Mass" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(latest?.elements.at(-1)?.id).toBe("mass");
  });

  it("gives a second new dimension an id the first does not have", () => {
    let latest: Color | undefined;
    render(
      <Harness
        onType={(type) => {
          latest = type;
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Add a dimension" }));
    fireEvent.keyDown(
      screen.getByRole("textbox", { name: "ID of dimension 3" }),
      { key: "Enter" },
    );
    fireEvent.click(screen.getByRole("button", { name: "Add a dimension" }));
    expect(idsOf(latest)).toEqual([
      "x",
      "velocity",
      "dimension_1",
      "dimension_2",
    ]);
  });

  it("keeps the id closed when an undo and redo mount the added row again", () => {
    let added: Color["elements"][number] | undefined;
    // The type comes from outside, the way the net replays its history.
    const view = (type: Color) => {
      const mutations: ElementMutations = {
        addTypeElement: ({ element }) => {
          added = element;
        },
        updateTypeElement: vi.fn(),
        removeTypeElement: vi.fn(),
        moveTypeElement: vi.fn(),
        renameEntity: vi.fn(),
      };
      return <Table type={type} mutations={mutations} />;
    };
    const { rerender } = render(view(satellite));
    fireEvent.click(screen.getByRole("button", { name: "Add a dimension" }));
    const grown = { ...satellite, elements: [...satellite.elements, added!] };
    rerender(view(grown));
    fireEvent.keyDown(
      screen.getByRole("textbox", { name: "ID of dimension 3" }),
      { key: "Enter" },
    );
    expect(screen.queryByRole("textbox")).toBeNull();

    rerender(view(satellite));
    rerender(view(grown));
    expect(listedIds()).toEqual(["x", "velocity", "dimension_1"]);
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("renames the attribute to the id a typed text stands for and refuses a taken one", () => {
    let latest: Color | undefined;
    const onRename = vi.fn();
    render(
      <Harness
        onType={(type) => {
          latest = type;
        }}
        onRename={onRename}
      />,
    );
    fireEvent.keyDown(typeId(1, "Position X"), { key: "Enter" });
    expect(onRename).toHaveBeenCalledExactlyOnceWith({
      kind: "typeElement",
      id: "x",
      to: "position_x",
      ownerId: "Satellite",
      targetComponentId: null,
    });
    expect(idsOf(latest)).toEqual(["position_x", "velocity"]);

    const input = typeId(2, "Position X");
    expect(input.title).toBe(
      "The ID `position_x` is taken. Every ID is unique.",
    );
    fireEvent.keyDown(input, { key: "Enter" });
    expect(onRename).toHaveBeenCalledTimes(1);
    expect(idsOf(latest)).toEqual(["position_x", "velocity"]);
    expect(listedIds()).toEqual(["position_x", "velocity"]);
  });

  it("refuses an empty id and a word code reads as something else", () => {
    let latest: Color | undefined;
    render(
      <Harness
        onType={(type) => {
          latest = type;
        }}
      />,
    );
    const empty = typeId(1, "  ");
    expect(empty.title).toBe("The ID of a dimension cannot be empty.");
    fireEvent.keyDown(empty, { key: "Enter" });

    const reserved = typeId(1, "constructor");
    expect(reserved.title).toContain("`constructor` is a word code reads");
    fireEvent.keyDown(reserved, { key: "Enter" });
    expect(idsOf(latest)).toEqual(["x", "velocity"]);
  });

  it("keeps focus in the row of an attribute that takes a new id", () => {
    render(<Harness />);
    const gutterOfRow = gutter(1);
    fireEvent.keyDown(typeId(1, "position"), { key: "Enter" });
    expect(listedIds()).toEqual(["position", "velocity"]);
    // The row is the one that was there: its attribute changed id.
    expect(gutter(1)).toBe(gutterOfRow);
  });

  it("drops the draft on Escape", () => {
    let latest: Color | undefined;
    render(
      <Harness
        onType={(type) => {
          latest = type;
        }}
      />,
    );
    const input = typeId(1, "Something else");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(latest?.elements[0]?.id).toBe("x");
    expect(listedIds()).toEqual(["x", "velocity"]);
  });

  it("moves a row with Alt and an arrow, focus travelling with it", () => {
    let latest: Color | undefined;
    render(
      <Harness
        onType={(type) => {
          latest = type;
        }}
      />,
    );
    const first = gutter(1);
    first.focus();
    fireEvent.keyDown(first, { key: "ArrowDown", altKey: true });
    expect(idsOf(latest)).toEqual(["velocity", "x"]);
    expect(document.activeElement).toBe(first);
    expect(first.getAttribute("aria-label")).toBe("Dimension 2 actions");
    // The row highlight follows the moved row.
    expect(first.closest("td")?.className).toContain(selectedRowCellStyle);
    expect(gutter(1).closest("td")?.className).not.toContain(
      selectedRowCellStyle,
    );

    // Past the edge nothing moves.
    fireEvent.keyDown(first, { key: "ArrowDown", altKey: true });
    expect(idsOf(latest)).toEqual(["velocity", "x"]);
  });

  it("deletes from the gutter, never the last dimension", () => {
    let latest: Color | undefined;
    render(
      <Harness
        onType={(type) => {
          latest = type;
        }}
      />,
    );
    fireEvent.keyDown(gutter(1), { key: "Delete" });
    expect(idsOf(latest)).toEqual(["velocity"]);
    fireEvent.keyDown(gutter(1), { key: "Delete" });
    expect(latest?.elements).toHaveLength(1);
  });

  it("offers no editing when read-only", () => {
    render(<Harness readOnly />);
    expect(
      screen.queryByRole("button", { name: "Add a dimension" }),
    ).toBeNull();
    fireEvent.click(idCell(1));
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(listedIds()).toEqual(["x", "velocity"]);
  });
});
