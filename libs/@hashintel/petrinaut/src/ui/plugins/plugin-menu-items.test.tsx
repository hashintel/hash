/** @vitest-environment jsdom */
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";

import { definePetrinautPlugin } from "./define-petrinaut-plugin";
import { usePluginMenuItems } from "./plugin-menu-items";
import { renderPlugins } from "./plugins-test-harness";

afterEach(cleanup);

/** Every menu item the plugins declare, drawn in order with the rows of its submenu. */
const MenuItems = () => (
  <ul>
    {usePluginMenuItems().map((item) => (
      <li key={item.id} data-item={item.id}>
        {item.label}
        {item.items?.map((row) => (
          <span key={row.id} data-row={row.id}>
            {row.label}
          </span>
        ))}
      </li>
    ))}
  </ul>
);

const itemIds = () =>
  screen.getAllByRole("listitem").map((item) => item.getAttribute("data-item"));

describe("usePluginMenuItems", () => {
  const netsPlugin = definePetrinautPlugin(
    {
      id: "test.nets",
      name: "Nets",
      menuItems: { new: { label: "New" }, open: { label: "Open" } },
    },
    {
      menuItems: {
        new: { run: () => {} },
        open: { items: [{ id: "a", label: "Net A", run: () => {} }] },
      },
    },
  );
  const examplesPlugin = definePetrinautPlugin(
    {
      id: "test.examples",
      name: "Examples",
      menuItems: { load: { label: "Load example" } },
    },
    { menuItems: { load: { items: [] } } },
  );

  it("lists the items in the host's order of plugins, then each manifest's order of keys", () => {
    const tourPlugin = definePetrinautPlugin(
      { id: "test.tour", name: "Tour", menuItems: { tour: { label: "Tour" } } },
      { menuItems: { tour: { run: () => {} } } },
    );

    renderPlugins([tourPlugin, netsPlugin], <MenuItems />);

    expect(itemIds()).toEqual([
      "test.tour.tour",
      "test.nets.new",
      "test.nets.open",
    ]);
    expect(screen.getByText("Net A").getAttribute("data-row")).toBe("a");
  });

  it("leaves out an item withheld with `when`, and a submenu with no row", () => {
    const withheldPlugin = definePetrinautPlugin(
      {
        id: "test.withheld",
        name: "Withheld",
        menuItems: { hidden: { label: "Hidden" }, shown: { label: "Shown" } },
      },
      {
        menuItems: {
          hidden: { run: () => {}, when: false },
          shown: { run: () => {}, when: true },
        },
      },
    );

    renderPlugins([examplesPlugin, withheldPlugin], <MenuItems />);

    expect(itemIds()).toEqual(["test.withheld.shown"]);
  });

  it("lists nothing when no plugin declares an item", () => {
    renderPlugins([], <MenuItems />);

    expect(screen.queryAllByRole("listitem")).toEqual([]);
  });
});
