/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { PetrinautInstanceContext } from "../../../../../../../react/document/instance-context";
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
  id: "satellite",
  name: "Satellite",
  iconSlug: "circle",
  displayColor: "#3366ff",
  elements: [
    { id: "x", name: "x", type: "real" },
    { id: "v", name: "velocity", type: "real" },
  ],
};

type ElementMutations = Pick<
  PetrinautMutations,
  | "addTypeElement"
  | "updateTypeElement"
  | "removeTypeElement"
  | "moveTypeElement"
>;

/** The table of an editable type, over an instance with these mutations. */
const Table = ({
  type,
  mutations,
  readOnly = false,
}: {
  type: Color;
  mutations: ElementMutations;
  readOnly?: boolean;
}) => (
  <PetrinautInstanceContext
    value={{ mutations, mutationRefusal: () => null } as unknown as Petrinaut}
  >
    <ReadOnlyReasonContext value={null}>
      <TypePropertiesContext value={{ type }}>
        <DimensionsTable readOnly={readOnly} />
      </TypePropertiesContext>
    </ReadOnlyReasonContext>
  </PetrinautInstanceContext>
);

/** Applies the element mutations to local state, the way the net does. */
const Harness = ({
  type: initialType = satellite,
  readOnly = false,
  onType,
}: {
  type?: Color;
  readOnly?: boolean;
  onType?: (type: Color) => void;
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
  };

  return <Table type={type} mutations={mutations} readOnly={readOnly} />;
};

const nameCell = (row: number) =>
  screen.getByRole("button", { name: `Name of dimension ${row}` });

const gutter = (row: number) =>
  screen.getByRole("button", { name: `Dimension ${row} actions` });

const listedNames = () =>
  screen
    .getAllByRole("button", { name: /^Name of dimension/ })
    .map((cell) => cell.textContent);

/** Opens the name editor with a keyboard click and types a new name. */
const typeName = (row: number, text: string) => {
  fireEvent.click(nameCell(row));
  const input = screen.getByRole("textbox", {
    name: `Name of dimension ${row}`,
  });
  fireEvent.change(input, { target: { value: text } });
  return input;
};

describe("Dimensions table", () => {
  it("lists the dimensions in order", () => {
    render(<Harness />);
    expect(listedNames()).toEqual(["x", "velocity"]);
  });

  it("adds a dimension from the trailing line and opens its name", () => {
    let latest: Color | undefined;
    render(
      <Harness
        onType={(type) => {
          latest = type;
        }}
      />,
    );
    fireEvent.click(screen.getByRole("button", { name: "Add a dimension" }));
    expect(latest?.elements.at(-1)).toMatchObject({
      name: "dimension_1",
      type: "real",
    });
    const input = screen.getByRole<HTMLInputElement>("textbox", {
      name: "Name of dimension 3",
    });
    fireEvent.change(input, { target: { value: "Mass" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(latest?.elements.at(-1)?.name).toBe("mass");
  });

  it("keeps the name closed when an undo and redo mount the added row again", () => {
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
      };
      return <Table type={type} mutations={mutations} />;
    };
    const { rerender } = render(view(satellite));
    fireEvent.click(screen.getByRole("button", { name: "Add a dimension" }));
    const grown = { ...satellite, elements: [...satellite.elements, added!] };
    rerender(view(grown));
    fireEvent.keyDown(
      screen.getByRole("textbox", { name: "Name of dimension 3" }),
      { key: "Enter" },
    );
    expect(screen.queryByRole("textbox")).toBeNull();

    rerender(view(satellite));
    rerender(view(grown));
    expect(listedNames()).toEqual(["x", "velocity", "dimension_1"]);
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("commits a typed name as an identifier and refuses a taken one", () => {
    let latest: Color | undefined;
    render(
      <Harness
        onType={(type) => {
          latest = type;
        }}
      />,
    );
    fireEvent.keyDown(typeName(1, "Position X"), { key: "Enter" });
    expect(latest?.elements.map((element) => element.name)).toEqual([
      "position_x",
      "velocity",
    ]);

    const input = typeName(2, "Position X");
    expect(input.title).toBe("Another dimension is already named position_x");
    fireEvent.keyDown(input, { key: "Enter" });
    expect(latest?.elements[1]?.name).toBe("velocity");
    expect(listedNames()).toEqual(["position_x", "velocity"]);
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
    const input = typeName(1, "Something else");
    fireEvent.keyDown(input, { key: "Escape" });
    expect(latest?.elements[0]?.name).toBe("x");
    expect(listedNames()).toEqual(["x", "velocity"]);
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
    expect(latest?.elements.map((element) => element.name)).toEqual([
      "velocity",
      "x",
    ]);
    expect(document.activeElement).toBe(first);
    expect(first.getAttribute("aria-label")).toBe("Dimension 2 actions");
    // The row highlight follows the moved row.
    expect(first.closest("td")?.className).toContain(selectedRowCellStyle);
    expect(gutter(1).closest("td")?.className).not.toContain(
      selectedRowCellStyle,
    );

    // Past the edge nothing moves.
    fireEvent.keyDown(first, { key: "ArrowDown", altKey: true });
    expect(latest?.elements.map((element) => element.name)).toEqual([
      "velocity",
      "x",
    ]);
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
    expect(latest?.elements.map((element) => element.name)).toEqual([
      "velocity",
    ]);
    fireEvent.keyDown(gutter(1), { key: "Delete" });
    expect(latest?.elements).toHaveLength(1);
  });

  it("offers no editing when read-only", () => {
    render(<Harness readOnly />);
    expect(
      screen.queryByRole("button", { name: "Add a dimension" }),
    ).toBeNull();
    fireEvent.click(nameCell(1));
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(listedNames()).toEqual(["x", "velocity"]);
  });
});

const machine: Color = {
  id: "machine",
  name: "Machine",
  iconSlug: "circle",
  displayColor: "#3366ff",
  elements: [
    { id: "load", name: "load", type: "real" },
    {
      id: "status",
      name: "status",
      type: "enum",
      values: [
        { id: "a", name: "idle" },
        { id: "b", name: "busy" },
      ],
    },
    { id: "mode", name: "mode", type: "enum", enumId: "shared" },
  ],
};

const chip = (name: string) =>
  screen.getByRole("button", { name: `Value ${name}` });

const chipNames = () =>
  screen
    .getAllByRole("button", { name: /^Value / })
    .map((button) => button.textContent);

/** The table of `machine`, and the values its `status` dimension holds. */
const renderMachine = (readOnly = false) => {
  const latest: { type?: Color } = {};
  render(
    <Harness
      type={machine}
      readOnly={readOnly}
      onType={(type) => {
        latest.type = type;
      }}
    />,
  );
  return () => latest.type?.elements[1]?.values;
};

describe("The values of an enum dimension", () => {
  it("lists the values of a dimension that owns them, and of no other", () => {
    renderMachine();
    expect(screen.getAllByRole("list")).toHaveLength(1);
    expect(screen.getByRole("list", { name: "Values of status" })).toBeTruthy();
    expect(chipNames()).toEqual(["idle", "busy"]);
  });

  it("renames a value in place and keeps its id", () => {
    const values = renderMachine();
    // A keyboard click opens the name.
    fireEvent.click(chip("busy"));
    const input = screen.getByRole("textbox", { name: "Name of busy" });
    fireEvent.change(input, { target: { value: "At work" } });
    fireEvent.keyDown(input, { key: "Enter" });
    expect(values()).toEqual([
      { id: "a", name: "idle" },
      { id: "b", name: "at_work" },
    ]);
  });

  it("refuses a name another value has, and drops the text on Escape", () => {
    const values = renderMachine();
    fireEvent.click(chip("busy"));
    const taken = screen.getByRole("textbox", { name: "Name of busy" });
    fireEvent.change(taken, { target: { value: "Idle" } });
    expect(taken.getAttribute("aria-invalid")).toBe("true");
    fireEvent.keyDown(taken, { key: "Enter" });
    expect(chipNames()).toEqual(["idle", "busy"]);

    fireEvent.click(chip("busy"));
    const dropped = screen.getByRole("textbox", { name: "Name of busy" });
    fireEvent.change(dropped, { target: { value: "paused" } });
    fireEvent.keyDown(dropped, { key: "Escape" });
    expect(values()?.map(({ name }) => name)).toEqual(["idle", "busy"]);
  });

  it("adds values on Enter and on a comma, the field staying open", () => {
    const values = renderMachine();
    fireEvent.click(
      screen.getByRole("button", { name: "Add a value to status" }),
    );
    const field = () =>
      screen.getByRole("textbox", { name: "New value of status" });
    fireEvent.change(field(), { target: { value: "Down" } });
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(chipNames()).toEqual(["idle", "busy", "down"]);

    fireEvent.change(field(), { target: { value: "paused, busy, off" } });
    expect(chipNames()).toEqual(["idle", "busy", "down", "paused"]);
    expect((field() as HTMLInputElement).value).toBe("off");

    fireEvent.keyDown(field(), { key: "Escape" });
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(values()?.map(({ name }) => name)).toEqual([
      "idle",
      "busy",
      "down",
      "paused",
    ]);
  });

  it("removes a value with Backspace, never the last", () => {
    const values = renderMachine();
    fireEvent.keyDown(chip("idle"), { key: "Backspace" });
    expect(values()).toEqual([{ id: "b", name: "busy" }]);
    fireEvent.keyDown(chip("busy"), { key: "Delete" });
    expect(values()).toEqual([{ id: "b", name: "busy" }]);
  });

  it("walks the chips with the arrows and moves one with Alt", () => {
    const values = renderMachine();
    const idle = chip("idle");
    idle.focus();
    fireEvent.keyDown(idle, { key: "ArrowRight" });
    expect(document.activeElement).toBe(chip("busy"));
    fireEvent.keyDown(chip("busy"), { key: "ArrowRight" });
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      "Add a value to status",
    );

    fireEvent.keyDown(idle, { key: "ArrowRight", altKey: true });
    expect(values()?.map(({ name }) => name)).toEqual(["busy", "idle"]);
  });

  it("steps from a dimension to its values and on to the next dimension", () => {
    renderMachine();
    const name = nameCell(2);
    name.focus();
    fireEvent.keyDown(name, { key: "ArrowDown" });
    expect(document.activeElement).toBe(chip("idle"));
    fireEvent.keyDown(chip("idle"), { key: "ArrowDown" });
    expect(document.activeElement).toBe(nameCell(3));
    fireEvent.keyDown(nameCell(3), { key: "ArrowUp" });
    expect(document.activeElement).toBe(chip("idle"));
  });

  it("shows the values and changes nothing when read-only", () => {
    const values = renderMachine(true);
    expect(chipNames()).toEqual(["idle", "busy"]);
    expect(
      screen.queryByRole("button", { name: "Add a value to status" }),
    ).toBeNull();
    fireEvent.click(chip("busy"));
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.keyDown(chip("busy"), { key: "Backspace" });
    expect(values()).toHaveLength(2);
  });
});
