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
import { use, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { ActiveNetContext } from "../../../../../../../react/document/active-net-context";
import {
  createWrapper,
  emptySdcpn,
} from "../../../../../../../react/editing/editor-test-harness";
import { EditorActionsContext } from "../../../../../../../react/state/editor-context";
import { EntityRowMenu } from "./entity-row-menu";

import type { EditorActions } from "../../../../../../../react/state/editor-context";
import type { Color, Petrinaut, Place } from "@hashintel/petrinaut-core";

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

/** The menu of the type's row, over an instance that holds `types`. */
const renderTypeMenu = (
  types: Color[],
  options: { readonly?: boolean; places?: Place[] },
) => {
  const { Wrapper, instance } = createWrapper({
    sdcpn: { ...emptySdcpn, types, places: options.places ?? [] },
    readonly: options.readonly,
  });
  const selectItem = vi.fn();

  const ActiveNet = ({ children }: { children: ReactNode }) => (
    <ActiveNetContext
      value={{
        ...use(ActiveNetContext),
        activeNet: {
          ...use(ActiveNetContext).activeNet,
          types: instance.definition.get().types,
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
        <EntityRowMenu id={order.id} type="type" />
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
    const { instance, selectItem } = renderTypeMenu([order], {});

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
    const { instance } = renderTypeMenu([order], {
      places: [
        {
          id: "0b8f4f8e-7d0c-4a43-9d6a-1f3a6a1c2b03",
          name: "Order2",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
    });

    openMenu();
    fireEvent.click(await screen.findByRole("menuitem", { name: "Duplicate" }));

    await waitFor(() => expect(typesOf(instance)).toHaveLength(2));
    expect(typesOf(instance)[1]!.name).toBe("Order3");
  });

  it("disables Duplicate in a read-only document", async () => {
    const { instance, selectItem } = renderTypeMenu([order], {
      readonly: true,
    });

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
