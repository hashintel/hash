// @vitest-environment jsdom

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { createCommandRegistry } from "@hashintel/petrinaut-core";

import { CommandRegistryProvider } from "../../../../react/commands/command-registry-provider";
import { PetrinautNavigationProvider } from "../../../../react/navigation/navigation-provider";
import { UserSettingsProvider } from "../../../../react/state/user-settings-provider";
import { codeEditorThemes } from "../../../monaco/code-editor-themes";
import { definePetrinautPlugin } from "../../../plugins/define-petrinaut-plugin";
import { renderPlugins } from "../../../plugins/plugins-test-harness";
import { nextFrame } from "../../../shared/readings.test-helpers";
import { PetrinautSlotsContext } from "../../../slots-context";
import { UserSettings } from "./user-settings";

import type {
  PetrinautNavigationState,
  PetrinautSettingsSection,
} from "../../../../react/navigation/navigation";
import type { PetrinautPlugin } from "../../../plugins/define-petrinaut-plugin";
import type { ReactNode } from "react";

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal("PointerEvent", MouseEvent);
  Object.defineProperty(HTMLElement.prototype, "scrollTo", {
    configurable: true,
    value: vi.fn(),
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  Reflect.deleteProperty(HTMLElement.prototype, "scrollTo");
});

const renderSettings = (
  initialState: Partial<PetrinautNavigationState> = {},
  settingsLabs?: ReactNode,
) => {
  const registry = createCommandRegistry();
  const result = render(
    <CommandRegistryProvider registry={registry}>
      <UserSettingsProvider>
        <PetrinautNavigationProvider initialState={initialState}>
          <PetrinautSlotsContext value={{ settingsLabs }}>
            <UserSettings />
          </PetrinautSlotsContext>
        </PetrinautNavigationProvider>
      </UserSettingsProvider>
    </CommandRegistryProvider>,
  );
  return { ...result, registry };
};

const voicePlugin = definePetrinautPlugin({
  id: "test.voice",
  name: "Voice",
  description: "Adds a voice setting.",
  author: "Tests",
  settings: {
    voice: {
      type: "boolean",
      default: false,
      label: "Voice",
      description: "Talk.",
      section: "labs",
    },
  },
})({});

const renderPluginSettings = (
  section: PetrinautSettingsSection,
  plugins: readonly PetrinautPlugin[] = [voicePlugin],
) =>
  renderPlugins(
    plugins,
    <PetrinautNavigationProvider
      initialState={{ overlay: { type: "user-settings", section } }}
    >
      <UserSettings />
    </PetrinautNavigationProvider>,
  );

/** The element that moves the dialog: the one around the section tabs. */
const dragArea = (dialog: HTMLElement) => {
  const tabs = dialog.querySelector('[data-scope="tabs"][data-part="root"]')!;
  return [
    ...dialog.querySelectorAll<HTMLElement>("[role='presentation']"),
  ].find((element) => element.contains(tabs))!;
};

describe("user settings", () => {
  it.each(["heading", "top padding"])(
    "drags from %s, stays within the viewport, and stops on release",
    async (dragSource) => {
      renderSettings({ overlay: { type: "user-settings" } });
      const dialog = await screen.findByRole("dialog");
      const heading = screen.getByRole("heading", { name: "General" });
      const handle = dragArea(dialog);
      vi.spyOn(
        heading.closest("header")!,
        "getBoundingClientRect",
      ).mockReturnValue(new DOMRect(100, 100, 400, 80));
      handle.setPointerCapture = vi.fn();
      const releasePointerCapture = vi.fn();
      handle.releasePointerCapture = releasePointerCapture;
      vi.spyOn(dialog, "getBoundingClientRect").mockReturnValue({
        x: 100,
        y: 100,
        left: 100,
        top: 100,
        right: 500,
        bottom: 500,
        width: 400,
        height: 400,
        toJSON: () => ({}),
      });
      vi.spyOn(dialog.parentElement!, "getBoundingClientRect").mockReturnValue(
        new DOMRect(0, 0, 1024, 768),
      );
      fireEvent.pointerDown(dragSource === "heading" ? heading : handle, {
        button: 0,
        clientX: 200,
        clientY: 150,
      });
      fireEvent.pointerMove(handle, { clientX: 250, clientY: 170 });
      await nextFrame();
      expect(dialog.style.getPropertyValue("--floating-panel-right")).toContain(
        "474px",
      );
      expect(dialog.style.getPropertyValue("--floating-panel-top")).toContain(
        "120px",
      );
      fireEvent.pointerMove(handle, { clientX: -1000, clientY: -1000 });
      await nextFrame();
      expect(dialog.style.getPropertyValue("--floating-panel-right")).toContain(
        "604px",
      );
      expect(dialog.style.getPropertyValue("--floating-panel-top")).toContain(
        "20px",
      );
      fireEvent.pointerUp(handle);
      fireEvent.pointerMove(handle, { clientX: 300, clientY: 300 });
      await nextFrame();
      expect(dialog.style.getPropertyValue("--floating-panel-right")).toContain(
        "604px",
      );
      expect(dialog.style.getPropertyValue("--floating-panel-top")).toContain(
        "20px",
      );
      expect(releasePointerCapture).toHaveBeenCalledOnce();
    },
  );

  it("keeps tabs and scrolled settings outside the drag area", async () => {
    renderSettings({ overlay: { type: "user-settings", section: "viewport" } });
    const dialog = await screen.findByRole("dialog");
    const heading = screen.getByRole("heading", { name: "Viewport" });
    const handle = dragArea(dialog);
    const setPointerCapture = vi.fn();
    handle.setPointerCapture = setPointerCapture;
    vi.spyOn(
      heading.closest("header")!,
      "getBoundingClientRect",
    ).mockReturnValue(new DOMRect(100, 100, 400, 80));
    const initialPosition = dialog.style.cssText;
    fireEvent.pointerDown(screen.getByRole("tab", { name: "General" }), {
      button: 0,
      clientX: 150,
      clientY: 150,
    });
    const panel = screen.getByRole("tabpanel");
    panel.scrollTop = 200;
    fireEvent.scroll(panel);
    fireEvent.pointerDown(screen.getByText("Minimap"), {
      button: 0,
      clientX: 300,
      clientY: 250,
    });
    fireEvent.pointerMove(handle, { clientX: 320, clientY: 270 });
    expect(setPointerCapture).not.toHaveBeenCalled();
    expect(dialog.style.cssText).toBe(initialPosition);
  });

  it.each([
    ["right", 820, 480, 100, 260],
    ["top-left", 700, 440, 140, 320],
  ] as const)(
    "resizes from %s and preserves size when changing sections",
    async (direction, width, height, top, right) => {
      renderSettings({ overlay: { type: "user-settings" } });
      const dialog = await screen.findByRole("dialog");
      vi.spyOn(dialog, "getBoundingClientRect").mockReturnValue(
        new DOMRect(200, 100, 760, 480),
      );
      vi.spyOn(dialog.parentElement!, "getBoundingClientRect").mockReturnValue(
        new DOMRect(0, 0, 1280, 900),
      );
      const handle = screen.getByRole("button", {
        name: `Resize User settings from ${direction}`,
      });
      handle.setPointerCapture = vi.fn();
      handle.releasePointerCapture = vi.fn();
      fireEvent.pointerDown(handle, { button: 0, clientX: 200, clientY: 100 });
      fireEvent.pointerMove(handle, { clientX: 260, clientY: 140 });
      fireEvent.pointerUp(handle);
      await nextFrame();
      expect(dialog.style.getPropertyValue("--floating-panel-width")).toContain(
        `${width}px`,
      );
      expect(
        dialog.style.getPropertyValue("--floating-panel-height"),
      ).toContain(`${height}px`);
      expect(dialog.style.getPropertyValue("--floating-panel-top")).toContain(
        `${top}px`,
      );
      expect(dialog.style.getPropertyValue("--floating-panel-right")).toContain(
        `${right}px`,
      );
      const sizeProperties = [
        "--floating-panel-width",
        "--floating-panel-height",
        "--floating-panel-top",
        "--floating-panel-right",
      ];
      const resizedStyle = sizeProperties.map((property) =>
        dialog.style.getPropertyValue(property),
      );
      fireEvent.click(screen.getByRole("tab", { name: "Viewport" }));
      await screen.findByRole("heading", { name: "Viewport" });
      await nextFrame();
      expect(
        sizeProperties.map((property) =>
          dialog.style.getPropertyValue(property),
        ),
      ).toEqual(resizedStyle);
    },
  );

  it("names a resize handle for each edge and corner", async () => {
    renderSettings({ overlay: { type: "user-settings" } });
    await screen.findByRole("dialog");
    expect(
      screen
        .getAllByRole("button", { name: /^Resize User settings from / })
        .map((handle) => handle.getAttribute("aria-label")),
    ).toEqual(
      [
        "top",
        "right",
        "bottom",
        "left",
        "top-left",
        "top-right",
        "bottom-left",
        "bottom-right",
      ].map((direction) => `Resize User settings from ${direction}`),
    );
  });

  it.each(["edit", "simulate", "actual"] as const)(
    "opens from the shortcut and palette in %s mode",
    async (mode) => {
      const { registry } = renderSettings({ mode });
      expect(
        registry
          .list()
          .find((command) => command.id === "petrinaut.settings.open")
          ?.shortcut,
      ).toBe("mod+,");
      fireEvent.keyDown(window, { key: ",", ctrlKey: true });
      expect(
        (await screen.findByRole("tab", { name: "General" })).getAttribute(
          "aria-selected",
        ),
      ).toBe("true");
      act(() => {
        registry.execute("petrinaut.settings.open");
      });
      expect(screen.getAllByRole("dialog")).toHaveLength(1);
    },
  );

  it("opens legacy viewport links and applies changes across tabs and remounts", async () => {
    const first = renderSettings({ overlay: { type: "viewport-settings" } });
    expect(
      (await screen.findByRole("tab", { name: "Viewport" })).getAttribute(
        "aria-selected",
      ),
    ).toBe("true");
    fireEvent.click(screen.getByRole("checkbox", { name: "Minimap" }));
    fireEvent.focus(screen.getByRole("tab", { name: "General" }));
    fireEvent.click(screen.getByRole("tab", { name: "General" }));
    await waitFor(() =>
      expect(
        screen
          .getByRole("tab", { name: "General" })
          .getAttribute("aria-selected"),
      ).toBe("true"),
    );
    fireEvent.focus(screen.getByRole("tab", { name: "Viewport" }));
    fireEvent.click(screen.getByRole("tab", { name: "Viewport" }));
    await waitFor(() =>
      expect(
        screen
          .getByRole("tab", { name: "Viewport" })
          .getAttribute("aria-selected"),
      ).toBe("true"),
    );
    expect(
      (screen.getByRole("checkbox", { name: "Minimap" }) as HTMLInputElement)
        .checked,
    ).toBe(false);
    first.unmount();
    renderSettings({ overlay: { type: "user-settings", section: "viewport" } });
    await screen.findByRole("tab", { name: "Viewport" });
    expect(
      (screen.getByRole("checkbox", { name: "Minimap" }) as HTMLInputElement)
        .checked,
    ).toBe(false);
  });

  it("opens through the palette without changing the workspace mode", async () => {
    const { registry } = renderSettings({
      mode: "simulate",
      simulateView: "experiments",
    });
    act(() => {
      registry.execute("petrinaut.settings.open");
    });
    expect(
      (await screen.findByRole("tab", { name: "General" })).getAttribute(
        "aria-selected",
      ),
    ).toBe("true");
  });

  it("offers four sections", async () => {
    renderSettings({ overlay: { type: "user-settings" } });
    await screen.findByRole("heading", { name: "General" });
    expect(screen.getAllByRole("tab").map((tab) => tab.textContent)).toEqual([
      "General",
      "Viewport",
      "Plugins",
      "Labs",
    ]);
  });

  it("offers every code editor theme as a card under General and saves the choice", async () => {
    renderSettings({ overlay: { type: "user-settings", section: "general" } });
    const picker = await screen.findByRole("radiogroup", { name: "Theme" });
    const cards = within(picker).getAllByRole("radio");
    expect(cards.map((card) => card.getAttribute("aria-label"))).toEqual(
      codeEditorThemes.map((theme) => theme.label),
    );
    expect(
      within(picker)
        .getByRole("radio", { checked: true })
        .getAttribute("aria-label"),
    ).toBe("Petrinaut Light");

    fireEvent.click(within(picker).getByRole("radio", { name: "HASH Light" }));
    expect(
      within(picker).getByRole("radio", { name: "HASH Light" }),
    ).toHaveProperty("ariaChecked", "true");
    expect(
      JSON.parse(localStorage.getItem("petrinaut:user-settings") ?? "{}"),
    ).toMatchObject({ codeEditorTheme: "hash-light" });
  });

  it("moves the theme selection with Left, Right, Home and End, and leaves Up and Down to the rows", async () => {
    renderSettings({ overlay: { type: "user-settings", section: "general" } });
    const picker = await screen.findByRole("radiogroup", { name: "Theme" });
    const [first, second] = codeEditorThemes;
    const last = codeEditorThemes.at(-1);
    const checkedLabel = () =>
      within(picker)
        .getByRole("radio", { checked: true })
        .getAttribute("aria-label");

    const animations = screen.getByRole("checkbox", { name: "Animations" });
    act(() => animations.focus());
    fireEvent.keyDown(animations, { key: "ArrowDown" });
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      first?.label,
    );

    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
    expect(checkedLabel()).toBe(second?.label);
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      second?.label,
    );

    fireEvent.keyDown(document.activeElement!, { key: "End" });
    expect(checkedLabel()).toBe(last?.label);
    fireEvent.keyDown(document.activeElement!, { key: "ArrowRight" });
    expect(checkedLabel()).toBe(first?.label);
    fireEvent.keyDown(document.activeElement!, { key: "ArrowLeft" });
    expect(checkedLabel()).toBe(last?.label);
    fireEvent.keyDown(document.activeElement!, { key: "Home" });
    expect(checkedLabel()).toBe(first?.label);

    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(animations);
  });

  it("walks settings with worksheet arrows and restores focus across columns", async () => {
    renderSettings({ overlay: { type: "user-settings", section: "viewport" } });
    const viewport = await screen.findByRole("tab", { name: "Viewport" });
    act(() => viewport.focus());
    fireEvent.keyDown(viewport, { key: "ArrowRight" });
    const minimap = screen.getByRole("checkbox", { name: "Minimap" });
    expect(document.activeElement).toBe(minimap);
    fireEvent.keyDown(minimap, { key: "ArrowDown" });
    const compactNodes = screen.getByRole("checkbox", {
      name: "Compact nodes",
    });
    expect(document.activeElement).toBe(compactNodes);
    fireEvent.keyDown(compactNodes, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(viewport);
    fireEvent.keyDown(viewport, { key: "ArrowRight" });
    expect(document.activeElement).toBe(compactNodes);
    fireEvent.keyDown(compactNodes, { key: "ArrowUp" });
    expect(document.activeElement).toBe(minimap);
  });

  it("keeps one content panel and walks a section from the top", async () => {
    renderSettings({ overlay: { type: "user-settings" } });
    const viewport = await screen.findByRole("tab", { name: "Viewport" });
    screen.getByRole("tabpanel").scrollTop = 200;
    act(() => viewport.focus());
    fireEvent.click(viewport);
    await waitFor(() =>
      expect(viewport.getAttribute("aria-selected")).toBe("true"),
    );
    expect(screen.getAllByRole("tabpanel", { hidden: true })).toHaveLength(1);
    expect(screen.getByRole("tabpanel").scrollTop).toBe(0);
    fireEvent.keyDown(viewport, { key: "ArrowRight" });
    expect(document.activeElement).toBe(
      screen.getByRole("checkbox", { name: "Minimap" }),
    );
    fireEvent.keyDown(document.activeElement!, { key: "ArrowDown" });
    const compactNodes = screen.getByRole("checkbox", {
      name: "Compact nodes",
    });
    expect(document.activeElement).toBe(compactNodes);
    fireEvent.keyDown(compactNodes, { key: "ArrowDown" });
    expect(document.activeElement).toBe(
      screen.getByRole("checkbox", { name: "Highlight on hover" }),
    );
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    expect(document.activeElement).toBe(compactNodes);
  });

  it("ignores modified shortcuts and unregisters when unmounted", async () => {
    const { registry, unmount } = renderSettings();
    fireEvent.keyDown(window, { key: ",", metaKey: true, shiftKey: true });
    expect(screen.queryByRole("dialog")).toBeNull();
    fireEvent.keyDown(window, { key: ",", metaKey: true });
    await screen.findByRole("dialog");
    unmount();
    await waitFor(() => expect(registry.list()).toHaveLength(0));
    const event = new KeyboardEvent("keydown", {
      key: ",",
      metaKey: true,
      cancelable: true,
    });
    window.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });
});

describe("Labs settings", () => {
  it("renders a plugin's Labs settings after the built-in groups and persists a toggle", async () => {
    renderPluginSettings("labs");
    await screen.findByRole("heading", { name: "Labs" });
    const regions = screen.getAllByRole("region");
    expect(
      regions.indexOf(screen.getByRole("region", { name: "Voice" })),
    ).toBeGreaterThan(
      regions.indexOf(screen.getByRole("region", { name: "Developer tools" })),
    );
    expect(screen.getByText("Talk.")).toBeTruthy();
    const voice = screen.getByRole("checkbox", {
      name: "Voice",
    }) as HTMLInputElement;
    expect(voice.checked).toBe(false);

    await act(async () => fireEvent.click(voice));
    expect(voice.checked).toBe(true);
    expect(
      JSON.parse(localStorage.getItem("petrinaut:plugin:test.voice") ?? "{}"),
    ).toEqual({ voice: true });
  });

  it("walks plugin Labs rows and crosses the existing focus flow", async () => {
    renderPluginSettings("labs");
    await screen.findByRole("heading", { name: "Labs" });
    const labs = screen.getByRole("tab", { name: "Labs" });
    const compilation = screen.getByRole("checkbox", {
      name: "Compilation output",
    });
    const voice = screen.getByRole("checkbox", { name: "Voice" });

    act(() => compilation.focus());
    fireEvent.keyDown(compilation, { key: "ArrowDown" });
    expect(document.activeElement).toBe(voice);
    fireEvent.keyDown(voice, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(labs);
  });

  it("renders host Labs content after the built-in groups", async () => {
    const withoutHost = renderSettings({
      overlay: { type: "user-settings", section: "labs" },
    });
    await screen.findByRole("heading", { name: "Labs" });
    expect(
      screen.queryByRole("region", { name: "Host AI settings" }),
    ).toBeNull();
    withoutHost.unmount();

    renderSettings(
      { overlay: { type: "user-settings", section: "labs" } },
      <section aria-label="Host AI settings">
        <button type="button">Use Brunch</button>
      </section>,
    );
    await screen.findByRole("heading", { name: "Labs" });
    expect(
      screen.getByRole("region", { name: "Host AI settings" }),
    ).toBeTruthy();
    expect(screen.getByRole("button", { name: "Use Brunch" })).toBeTruthy();
  });

  it("walks enabled host Labs controls and crosses the existing focus flow", async () => {
    renderSettings(
      { overlay: { type: "user-settings", section: "labs" } },
      <section aria-label="Host AI settings">
        <button type="button" disabled>
          Unavailable first
        </button>
        <button type="button">First host control</button>
        <button type="button" aria-disabled="true">
          Unavailable middle
        </button>
        <button type="button">Last host control</button>
      </section>,
    );
    await screen.findByRole("heading", { name: "Labs" });
    const labs = screen.getByRole("tab", { name: "Labs" });
    const compilation = screen.getByRole("checkbox", {
      name: "Compilation output",
    });
    const first = screen.getByRole("button", {
      name: "First host control",
    });
    const last = screen.getByRole("button", { name: "Last host control" });

    act(() => compilation.focus());
    fireEvent.keyDown(compilation, { key: "ArrowDown" });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: "ArrowDown" });
    expect(document.activeElement).toBe(last);
    fireEvent.keyDown(last, { key: "ArrowUp" });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: "ArrowUp" });
    expect(document.activeElement).toBe(compilation);

    act(() => last.focus());
    fireEvent.keyDown(last, { key: "ArrowLeft" });
    expect(document.activeElement).toBe(labs);
    fireEvent.keyDown(labs, { key: "ArrowRight" });
    expect(document.activeElement).toBe(last);
  });
});

describe("AI assistant settings", () => {
  const assistantPlugin = (id: string, name: string) =>
    definePetrinautPlugin({ id, name, assistant: true })({
      assistant: { content: null },
    });
  const chat = assistantPlugin("test.chat", "Chat");
  const composer = assistantPlugin("test.composer", "Composer");

  it("offers no choice while one plugin provides an assistant", async () => {
    renderPluginSettings("general", [chat]);
    await screen.findByRole("heading", { name: "General" });
    expect(screen.queryByRole("combobox", { name: "Assistant" })).toBeNull();
  });

  it("lists the assistants in General and keeps the one chosen", async () => {
    renderPluginSettings("general", [chat, composer]);
    const picker = await screen.findByRole("combobox", { name: "Assistant" });
    expect(picker.textContent).toContain("Chat");

    fireEvent.click(picker);
    fireEvent.click(await screen.findByRole("option", { name: "Composer" }));

    await waitFor(() => expect(picker.textContent).toContain("Composer"));
    expect(
      JSON.parse(localStorage.getItem("petrinaut:user-settings") ?? "{}"),
    ).toMatchObject({ assistantPluginId: "test.composer" });
  });

  it("lets the picker own its keyboard interaction while it is open", async () => {
    renderPluginSettings("general", [chat, composer]);
    const picker = await screen.findByRole("combobox", { name: "Assistant" });
    const theme = within(
      screen.getByRole("radiogroup", { name: "Theme" }),
    ).getByRole("radio", { checked: true });
    act(() => theme.focus());
    fireEvent.keyDown(theme, { key: "ArrowDown" });
    expect(document.activeElement).toBe(picker);
    fireEvent.keyDown(picker, { key: "ArrowUp" });
    expect(document.activeElement).toBe(theme);
    fireEvent.keyDown(theme, { key: "ArrowDown" });
    fireEvent.keyDown(picker, { key: "Enter" });
    await waitFor(() =>
      expect(picker.getAttribute("aria-expanded")).toBe("true"),
    );
    await waitFor(() =>
      expect(document.activeElement).toBe(screen.getByRole("listbox")),
    );
    fireEvent.keyDown(document.activeElement!, { key: "ArrowUp" });
    expect(screen.getByRole("listbox")).toBeTruthy();
    expect(document.activeElement).not.toBe(theme);
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    await waitFor(() =>
      expect(picker.getAttribute("aria-expanded")).toBe("false"),
    );
    expect(screen.getByRole("dialog", { name: "User settings" })).toBeTruthy();
  });
});

describe("Plugins settings", () => {
  it("lists plugins with what they contribute and switches one off", async () => {
    renderPluginSettings("plugins");
    await screen.findByRole("heading", { name: "Plugins" });
    const table = screen.getByRole("region", { name: "Installed plugins" });
    expect(table.textContent).toContain("1 plugin1 running");
    const row = within(table).getByRole("group", { name: "Voice" });

    // Collapsed, the row is its one line; the details stay hidden from
    // assistive technology until it opens.
    const disclosure = within(row).getByRole("button", {
      name: "Voice by Tests",
    });
    const details = () =>
      within(row).getByText("Adds a voice setting.").closest("[aria-hidden]");
    expect(details()?.getAttribute("aria-hidden")).toBe("true");
    fireEvent.click(disclosure);
    expect(details()?.getAttribute("aria-hidden")).toBe("false");
    expect(
      within(row)
        .getAllByRole("listitem")
        .map((item) => item.textContent),
    ).toEqual(["Setting Voice · Labs"]);

    const enabled = within(row).getByRole("checkbox", {
      name: "Voice",
    }) as HTMLInputElement;
    expect(enabled.checked).toBe(true);
    await act(async () => fireEvent.click(enabled));
    expect(enabled.checked).toBe(false);
    expect(table.textContent).toContain("1 plugin0 running");
    expect(
      JSON.parse(localStorage.getItem("petrinaut:user-settings") ?? "{}"),
    ).toMatchObject({ disabledPluginIds: ["test.voice"] });

    // A plugin that is off contributes nothing, and the dialog stays open.
    fireEvent.click(screen.getByRole("tab", { name: "Labs" }));
    await screen.findByRole("heading", { name: "Labs" });
    expect(screen.queryByRole("region", { name: "Voice" })).toBeNull();
  });

  it("explains that no plugins were passed", async () => {
    renderPluginSettings("plugins", []);
    await screen.findByRole("heading", { name: "Plugins" });
    expect(screen.getByText("This editor has no plugins.")).toBeTruthy();
  });
});
