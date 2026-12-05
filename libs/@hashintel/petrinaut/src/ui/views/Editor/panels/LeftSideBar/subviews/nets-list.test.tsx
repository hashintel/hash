/** @vitest-environment jsdom */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { use, useState, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import {
  createJsonDocHandle,
  createPetrinaut,
  type Component,
} from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../../../../../../react/document/active-net-context";
import { PetrinautInstanceContext } from "../../../../../../react/document/instance-context";
import { SDCPNContext } from "../../../../../../react/document/sdcpn-context";
import { useStore } from "../../../../../../react/shared/use-store";
import { PetrinautPresentationProvider } from "../../../../../presentation/presentation-provider";
import { NetNavigationList, NetsHeaderAction } from "./nets-list";

import type { PetrinautPresentationProfile } from "../../../../../presentation/presentation-context";

afterEach(cleanup);

const component = (id: string): Component => ({
  id,
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
});

/**
 * The list over a document with the components Belt and Scale, below the
 * button of its header when `withHeaderAction` asks for it. The list follows
 * the document and the open net as the editor's providers make it.
 */
const renderList = ({
  readonly = false,
  profile = "editor",
  open = "Root",
  withHeaderAction = false,
}: {
  readonly?: boolean;
  profile?: PetrinautPresentationProfile;
  open?: "Root" | "Belt" | "Scale";
  withHeaderAction?: boolean;
} = {}) => {
  const instance = createPetrinaut({
    document: createJsonDocHandle({
      initial: {
        places: [],
        transitions: [],
        types: [],
        differentialEquations: [],
        parameters: [],
        components: [component("Belt"), component("Scale")],
      },
    }),
  });
  const onSelect = vi.fn();
  const openId = open === "Root" ? null : open;

  const Wrapper = ({ children }: { children: ReactNode }) => {
    const document = use(SDCPNContext);
    const activeNet = use(ActiveNetContext);
    const petriNetDefinition = useStore(instance.definition);
    const [activeComponentId, setActiveComponentId] = useState<string | null>(
      openId,
    );
    return (
      <PetrinautInstanceContext value={instance}>
        <SDCPNContext value={{ ...document, petriNetDefinition, readonly }}>
          <ActiveNetContext
            value={{ ...activeNet, activeComponentId, setActiveComponentId }}
          >
            <PetrinautPresentationProvider profile={profile}>
              {children}
            </PetrinautPresentationProvider>
          </ActiveNetContext>
        </SDCPNContext>
      </PetrinautInstanceContext>
    );
  };
  render(
    <>
      {withHeaderAction ? <NetsHeaderAction /> : null}
      <NetNavigationList onSelect={onSelect} />
    </>,
    { wrapper: Wrapper },
  );

  return {
    onSelect,
    componentIds: () =>
      (instance.definition.get().components ?? []).map(({ id }) => id),
  };
};

/** A row by the id it shows: its accessible name goes on with its buttons'. */
const row = (id: string) =>
  screen.getByRole("option", {
    name: (accessibleName) => accessibleName.startsWith(id),
  });
const openNet = () => screen.getByRole("option", { selected: true });

/** Opens the rename input of a row and types an id into it. */
const typeId = (rowId: string, text: string): HTMLInputElement => {
  fireEvent.doubleClick(row(rowId));
  const input = screen.getByRole<HTMLInputElement>("textbox");
  fireEvent.change(input, { target: { value: text } });
  return input;
};

describe("the Nets list", () => {
  it("lists Root and every component, with the open net selected", () => {
    renderList({ open: "Scale" });

    expect(screen.getAllByRole("option")).toEqual([
      row("Root"),
      row("Belt"),
      row("Scale"),
    ]);
    expect(openNet()).toBe(row("Scale"));
  });

  it("opens a net on a click or on Enter, and tells its host each time", () => {
    const { onSelect } = renderList();

    fireEvent.click(row("Belt"));
    expect(openNet()).toBe(row("Belt"));
    expect(onSelect).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(row("Root"), { key: "Enter" });
    expect(openNet()).toBe(row("Root"));
    expect(onSelect).toHaveBeenCalledTimes(2);
  });

  it("renames a component on a double click, with its id selected to type over", () => {
    const { onSelect, componentIds } = renderList();

    fireEvent.doubleClick(row("Belt"));
    const input = screen.getByRole<HTMLInputElement>("textbox");
    expect(input.value).toBe("Belt");
    expect(document.activeElement).toBe(input);
    expect([input.selectionStart, input.selectionEnd]).toEqual([0, 4]);

    fireEvent.change(input, { target: { value: "  Conveyor " } });
    // A click in the input places the caret and does not open the net.
    fireEvent.click(input);
    fireEvent.keyDown(input, { key: "Enter" });

    expect(componentIds()).toEqual(["Conveyor", "Scale"]);
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("commits the new id when the input loses focus", () => {
    const { componentIds } = renderList();

    fireEvent.blur(typeId("Scale", "Gauge"));

    expect(componentIds()).toEqual(["Belt", "Gauge"]);
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("takes the nearest id for a text that is not one", () => {
    const { componentIds } = renderList();

    fireEvent.keyDown(typeId("Belt", "packing line"), { key: "Enter" });

    expect(componentIds()).toEqual(["PackingLine", "Scale"]);
  });

  it("keeps the open net open under its new id", () => {
    const { componentIds } = renderList({ open: "Belt" });

    fireEvent.keyDown(typeId("Belt", "Conveyor"), { key: "Enter" });

    expect(componentIds()).toEqual(["Conveyor", "Scale"]);
    expect(openNet()).toBe(row("Conveyor"));
  });

  it.each([
    ["on Escape", "Conveyor", "Escape"],
    ["when the new one is blank", "   ", "Enter"],
    ["when another component has the new one", "Scale", "Enter"],
  ])("keeps the id %s", (_when, typed, key) => {
    const { componentIds } = renderList();

    fireEvent.keyDown(typeId("Belt", typed), { key });

    expect(componentIds()).toEqual(["Belt", "Scale"]);
    expect(row("Belt")).toBeTruthy();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("says why an id cannot be taken while it is typed", () => {
    renderList();

    const input = typeId("Belt", "Scale");
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(input.title).toBe("The ID `Scale` is taken. Every ID is unique.");

    fireEvent.change(input, { target: { value: "Conveyor" } });
    expect(input.getAttribute("aria-invalid")).toBe("false");
    expect(input.title).toBe("");
  });

  it("adds a component under an id no component has", () => {
    const { componentIds } = renderList({ withHeaderAction: true });

    fireEvent.click(screen.getByRole("button", { name: "Add component" }));
    fireEvent.click(screen.getByRole("button", { name: "Add component" }));

    expect(componentIds()).toEqual([
      "Belt",
      "Scale",
      "Component1",
      "Component2",
    ]);
  });

  it("deletes a component from its row button or with Delete, and goes back to Root when it was open", () => {
    const { componentIds } = renderList({ open: "Belt" });

    fireEvent.click(
      within(row("Belt")).getByRole("button", { name: "Delete component" }),
    );
    expect(componentIds()).toEqual(["Scale"]);
    expect(openNet()).toBe(row("Root"));

    fireEvent.keyDown(row("Scale"), { key: "Delete" });
    expect(componentIds()).toEqual([]);
    expect(document.activeElement).toBe(row("Root"));
  });

  it("keeps Root on Delete", () => {
    const { componentIds } = renderList();

    fireEvent.keyDown(row("Root"), { key: "Delete" });

    expect(componentIds()).toEqual(["Belt", "Scale"]);
    expect(screen.getAllByRole("option")).toHaveLength(3);
  });

  it("refuses a rename and a delete in a read-only document", () => {
    const { componentIds } = renderList({ readonly: true });

    fireEvent.doubleClick(row("Belt"));
    expect(screen.queryByRole("textbox")).toBeNull();

    const deleteButton = within(row("Belt")).getByRole<HTMLButtonElement>(
      "button",
      { name: "Delete component" },
    );
    expect(deleteButton.disabled).toBe(true);
    fireEvent.keyDown(row("Belt"), { key: "Delete" });
    expect(componentIds()).toEqual(["Belt", "Scale"]);
  });

  it("offers no rename, options or delete where the presentation hides what edits the net", () => {
    const { componentIds } = renderList({ profile: "review" });

    expect(screen.queryAllByRole("button")).toEqual([]);
    fireEvent.doubleClick(row("Belt"));
    expect(screen.queryByRole("textbox")).toBeNull();
    fireEvent.keyDown(row("Belt"), { key: "Delete" });
    expect(componentIds()).toEqual(["Belt", "Scale"]);
  });
});
