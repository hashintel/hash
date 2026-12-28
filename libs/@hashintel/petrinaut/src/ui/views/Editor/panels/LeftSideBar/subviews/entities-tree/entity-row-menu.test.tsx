/**
 * @vitest-environment jsdom
 */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { use, type ComponentProps, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ActiveNetContext } from "../../../../../../../react/document/active-net-context";
import {
  createWrapper,
  emptySdcpn,
} from "../../../../../../../react/editing/editor-test-harness";
import { EditorActionsContext } from "../../../../../../../react/state/editor-context";
import { EntityRowMenu } from "./entity-row-menu";

import type { EditorActions } from "../../../../../../../react/state/editor-context";
import type {
  Color,
  DifferentialEquation,
  Parameter,
  Petrinaut,
  Place,
  SDCPN,
} from "@hashintel/petrinaut-core";

afterEach(cleanup);

const order: Color = {
  id: "0b8f4f8e-7d0c-4a43-9d6a-1f3a6a1c2b01",
  name: "Order",
  description: "A customer order",
  iconSlug: "square",
  displayColor: "#3b82f6",
  elements: [
    {
      id: "0b8f4f8e-7d0c-4a43-9d6a-1f3a6a1c2b02",
      name: "quantity",
      type: "integer",
    },
  ],
};

const cooling: DifferentialEquation = {
  id: "0b8f4f8e-7d0c-4a43-9d6a-1f3a6a1c2b04",
  name: "Cooling",
  colorId: order.id,
  code: "return { quantity: -parameters.cooling_rate };",
  arity: 1,
};

const coolingRate: Parameter = {
  id: "0b8f4f8e-7d0c-4a43-9d6a-1f3a6a1c2b05",
  name: "cooling_rate",
  type: "real",
  defaultValue: "0.25",
};

const placeNamed = (name: string): Place => ({
  id: "0b8f4f8e-7d0c-4a43-9d6a-1f3a6a1c2b03",
  name,
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
});

/** The menu of `row`, over an instance that holds `net`. */
const renderRowMenu = (
  row: ComponentProps<typeof EntityRowMenu>,
  net: Partial<SDCPN>,
  options: { readonly?: boolean } = {},
) => {
  const { Wrapper, instance } = createWrapper({
    sdcpn: { ...emptySdcpn, ...net },
    readonly: options.readonly,
  });
  const selectItem = vi.fn();

  const ActiveNet = ({ children }: { children: ReactNode }) => (
    <ActiveNetContext
      value={{
        ...use(ActiveNetContext),
        activeNet: {
          ...use(ActiveNetContext).activeNet,
          ...instance.definition.get(),
        },
      }}
    >
      <EditorActionsContext value={{ selectItem } as unknown as EditorActions}>
        {children}
      </EditorActionsContext>
    </ActiveNetContext>
  );

  render(
    <Wrapper>
      <ActiveNet>
        <EntityRowMenu id={row.id} type={row.type} />
      </ActiveNet>
    </Wrapper>,
  );

  return { instance, selectItem };
};

const openMenu = () =>
  fireEvent.click(screen.getByRole("button", { name: "More options" }));

const typesOf = (instance: Petrinaut) => instance.definition.get().types;

describe("a token type's row menu", () => {
  it("duplicates the type into an editable copy, and selects it", async () => {
    const { instance, selectItem } = renderRowMenu(
      { id: order.id, type: "type" },
      { types: [order] },
    );

    openMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Duplicate" }));

    await waitFor(() => expect(typesOf(instance)).toHaveLength(2));
    const [original, copy] = typesOf(instance);
    expect(original).toEqual(order);
    expect(copy).toMatchObject({
      name: "Order2",
      description: order.description,
      iconSlug: order.iconSlug,
      displayColor: order.displayColor,
      elements: [{ name: "quantity", type: "integer" }],
    });
    expect(copy!.id).not.toBe(order.id);
    expect(copy!.elements[0]!.id).not.toBe(order.elements[0]!.id);
    expect(selectItem).toHaveBeenCalledExactlyOnceWith({
      type: "type",
      id: copy!.id,
    });

    // Editing the copy leaves the original as it was.
    instance.mutations.updateType({
      typeId: copy!.id,
      update: { name: "Return" },
    });
    instance.mutations.updateTypeElement({
      typeId: copy!.id,
      elementId: copy!.elements[0]!.id,
      update: { name: "reason" },
    });

    expect(typesOf(instance)).toEqual([
      order,
      {
        ...copy,
        name: "Return",
        elements: [{ ...copy!.elements[0], name: "reason" }],
      },
    ]);
  });

  it("names the copy after every name of the net, not only the types'", async () => {
    const { instance } = renderRowMenu(
      { id: order.id, type: "type" },
      { types: [order], places: [placeNamed("Order2")] },
    );

    openMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Duplicate" }));

    await waitFor(() => expect(typesOf(instance)).toHaveLength(2));
    expect(typesOf(instance)[1]!.name).toBe("Order3");
  });

  it("disables Duplicate in a read-only document", async () => {
    const { instance, selectItem } = renderRowMenu(
      { id: order.id, type: "type" },
      { types: [order] },
      { readonly: true },
    );

    openMenu();
    const duplicate = await screen.findByRole("menuitem", {
      name: "Duplicate",
    });
    expect(duplicate.hasAttribute("data-disabled")).toBe(true);
    fireEvent.click(duplicate);

    expect(typesOf(instance)).toEqual([order]);
    expect(selectItem).not.toHaveBeenCalled();
  });
});

describe("a differential equation's row menu", () => {
  const row = { id: cooling.id, type: "differentialEquation" } as const;
  const net = {
    types: [order],
    differentialEquations: [cooling],
    parameters: [coolingRate],
  };
  const equationsOf = (instance: Petrinaut) =>
    instance.definition.get().differentialEquations;

  it("duplicates the equation with its code and token type, and selects the copy", async () => {
    const { instance, selectItem } = renderRowMenu(row, net);

    openMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Duplicate" }));

    await waitFor(() => expect(equationsOf(instance)).toHaveLength(2));
    const [original, copy] = equationsOf(instance);
    expect(original).toEqual(cooling);
    expect(copy).toEqual({ ...cooling, id: copy!.id, name: "Cooling2" });
    expect(copy!.id).not.toBe(cooling.id);
    expect(selectItem).toHaveBeenCalledExactlyOnceWith({
      type: "differentialEquation",
      id: copy!.id,
    });

    // Editing the copy leaves the original as it was.
    const update = { name: "Heating", code: "return { quantity: 1 };" };
    instance.mutations.updateDifferentialEquation({
      equationId: copy!.id,
      update,
    });

    expect(equationsOf(instance)).toEqual([cooling, { ...copy, ...update }]);
  });

  it("names the copy after every name of the net, not only the equations'", async () => {
    const { instance } = renderRowMenu(row, {
      ...net,
      places: [placeNamed("Cooling2")],
    });

    openMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Duplicate" }));

    await waitFor(() => expect(equationsOf(instance)).toHaveLength(2));
    expect(equationsOf(instance)[1]!.name).toBe("Cooling3");
  });

  it("disables Duplicate in a read-only document", async () => {
    const { instance, selectItem } = renderRowMenu(row, net, {
      readonly: true,
    });

    openMenu();
    const duplicate = await screen.findByRole("menuitem", {
      name: "Duplicate",
    });
    expect(duplicate.hasAttribute("data-disabled")).toBe(true);
    fireEvent.click(duplicate);

    expect(equationsOf(instance)).toEqual([cooling]);
    expect(selectItem).not.toHaveBeenCalled();
  });
});

describe("a parameter's row menu", () => {
  const row = { id: coolingRate.id, type: "parameter" } as const;
  const net = {
    types: [order],
    differentialEquations: [cooling],
    parameters: [coolingRate],
  };
  const parametersOf = (instance: Petrinaut) =>
    instance.definition.get().parameters;

  it("duplicates the parameter with its type and default value, and selects the copy", async () => {
    const { instance, selectItem } = renderRowMenu(row, net);

    openMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Duplicate" }));

    await waitFor(() => expect(parametersOf(instance)).toHaveLength(2));
    const [original, copy] = parametersOf(instance);
    expect(original).toEqual(coolingRate);
    expect(copy).toEqual({
      ...coolingRate,
      id: copy!.id,
      name: "cooling_rate_2",
    });
    expect(copy!.id).not.toBe(coolingRate.id);
    expect(selectItem).toHaveBeenCalledExactlyOnceWith({
      type: "parameter",
      id: copy!.id,
    });

    // Renaming the copy leaves the original and the code that reads it as they were.
    const update = { name: "heating_rate", defaultValue: "0.5" };
    instance.mutations.updateParameter({ parameterId: copy!.id, update });

    expect(parametersOf(instance)).toEqual([
      coolingRate,
      { ...copy, ...update },
    ]);
    expect(instance.definition.get().differentialEquations).toEqual([cooling]);
  });

  it("takes the next number no parameter has", async () => {
    const second: Parameter = {
      ...coolingRate,
      id: "0b8f4f8e-7d0c-4a43-9d6a-1f3a6a1c2b06",
      name: "cooling_rate_2",
    };
    const { instance } = renderRowMenu(row, {
      ...net,
      parameters: [coolingRate, second],
    });

    openMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Duplicate" }));

    await waitFor(() => expect(parametersOf(instance)).toHaveLength(3));
    expect(parametersOf(instance)[2]!.name).toBe("cooling_rate_3");
  });

  it("disables Duplicate in a read-only document", async () => {
    const { instance, selectItem } = renderRowMenu(row, net, {
      readonly: true,
    });

    openMenu();
    const duplicate = await screen.findByRole("menuitem", {
      name: "Duplicate",
    });
    expect(duplicate.hasAttribute("data-disabled")).toBe(true);
    fireEvent.click(duplicate);

    expect(parametersOf(instance)).toEqual([coolingRate]);
    expect(selectItem).not.toHaveBeenCalled();
  });
});
