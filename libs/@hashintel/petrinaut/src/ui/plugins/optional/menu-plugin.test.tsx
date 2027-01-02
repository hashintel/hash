/** @vitest-environment jsdom */
import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { definePetrinautPlugin } from "../define-petrinaut-plugin";
import { PluginToolbarItems } from "../plugin-outlets";
import { renderPlugins } from "../plugins-test-harness";
import { menuPlugin } from "./menu-plugin";

beforeEach(() => {
  localStorage.clear();
});

afterEach(cleanup);

const TopBarStart = () => <PluginToolbarItems place="top-bar-start" />;

/** Opens the menu and reads the text of its items, top to bottom. */
const openMenu = async () => {
  fireEvent.click(screen.getByRole("button", { name: "Menu" }));
  const menu = await screen.findByRole("menu");

  return within(menu)
    .getAllByRole("menuitem")
    .map((item) => item.textContent);
};

describe("menuPlugin", () => {
  it("keeps the id `hash.menu`, and has no off switch", () => {
    expect(menuPlugin.manifest.id).toBe("hash.menu");
    expect(menuPlugin.manifest.required).toBe(true);
  });

  it("lists its own items when no plugin declares one", async () => {
    renderPlugins([menuPlugin], <TopBarStart />);

    const items = await openMenu();

    expect(items).toHaveLength(4);
    expect(items[0]).toBe("Export");
    expect(items[1]).toContain("Layout");
    expect(items[2]).toContain("User settings");
    expect(items[3]).toBe("Docs");
  });

  it("leaves Layout out of a read-only editor", async () => {
    renderPlugins([menuPlugin], <TopBarStart />, { readonly: true });

    const items = await openMenu();

    expect(items.some((item) => item.includes("Layout"))).toBe(false);
  });

  it("lists the items plugins declare before its own, in the order of the plugins, and runs one", async () => {
    const create = vi.fn();
    const netsPlugin = definePetrinautPlugin(
      { id: "test.nets", name: "Nets", menuItems: { new: { label: "New" } } },
      { menuItems: { new: { run: create } } },
    );
    const examplesPlugin = definePetrinautPlugin(
      {
        id: "test.examples",
        name: "Examples",
        menuItems: { load: { label: "Load example" } },
      },
      {
        menuItems: {
          load: { items: [{ id: "sir", label: "SIR", run: () => {} }] },
        },
      },
    );

    // The menu is last in the host's list: its own items still come last.
    renderPlugins([netsPlugin, examplesPlugin, menuPlugin], <TopBarStart />);

    expect((await openMenu()).slice(0, 3)).toEqual([
      "New",
      "Load example",
      "Export",
    ]);

    fireEvent.click(screen.getByRole("menuitem", { name: "New" }));
    // The menu runs an item once it has closed.
    await vi.waitFor(() => expect(create).toHaveBeenCalledOnce());
  });
});
