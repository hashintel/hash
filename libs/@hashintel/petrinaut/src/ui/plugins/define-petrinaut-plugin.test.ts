import { describe, expect, it } from "vitest";

import {
  definePetrinautPlugin,
  pluginCommandId,
  pluginMenuItemId,
  pluginRuntime,
  pluginService,
  type PetrinautPluginManifest,
  type PluginApi,
  type PluginHook,
} from "./define-petrinaut-plugin";
import { defineVisualizer } from "./plugin-visualizer";

import type { PluginWindows } from "./plugin-windows";

const noop = () => {};

const PalettePlugin = definePetrinautPlugin({
  id: "test.palette",
  name: "Palette",
  buttons: { toggle: { label: "Toggle", place: "top-bar-end" } },
});

const CommandsPlugin = definePetrinautPlugin({
  id: "test.commands",
  name: "Commands",
  commands: { open: { label: "Open" } },
  buttons: { open: { label: "Open", place: "top-bar-end" } },
});

const RootPlugin = definePetrinautPlugin({
  id: "test.root",
  name: "Root",
  root: true,
});

const AssistantPlugin = definePetrinautPlugin({
  id: "test.assistant",
  name: "Assistant",
  assistant: true,
});

const DrawingPlugin = definePetrinautPlugin({
  id: "test.drawing",
  name: "Drawing",
  visualizer: true,
});

const NoticePlugin = definePetrinautPlugin({
  id: "test.notice",
  name: "Notice",
  readOnlyAction: { label: "Make a copy" },
});

const EditorPlugin = definePetrinautPlugin({
  id: "test.editor",
  name: "Editor",
  access: { document: "read", editor: "read" },
  settings: {
    mode: { type: "enum", options: ["a", "b"], default: "a", label: "Mode" },
  },
  provides: pluginService<{ ready: boolean }>(),
});

describe("definePetrinautPlugin", () => {
  it("exposes the manifest and gives each plugin a new host key", () => {
    const contributions = {
      buttons: { toggle: { icon: null, onClick: noop } },
    };
    const first = PalettePlugin(contributions);
    const second = PalettePlugin(contributions);

    expect(PalettePlugin.manifest.id).toBe("test.palette");
    expect(first[pluginRuntime].hostKey).not.toBe(
      second[pluginRuntime].hostKey,
    );
    expect(first[pluginRuntime].hook(undefined as never)).toBe(contributions);
  });

  it("types the api and the contributions from the manifest", () => {
    const useEditorPlugin: PluginHook<typeof EditorPlugin> = (api) => {
      const mode: "a" | "b" = api.settings.get("mode");
      // @ts-expect-error A value outside an enum's options.
      api.settings.set("mode", "c");
      // @ts-expect-error A reader has no edits.
      void api.document.edit;
      // @ts-expect-error An undeclared family is absent.
      void api.experiments;
      const editorMode: "edit" | "simulate" | "actual" =
        api.editor.navigation.get().mode;
      // @ts-expect-error A reader cannot navigate.
      void api.editor.navigate;
      void editorMode;

      return { provides: { ready: mode === "a" } };
    };

    // @ts-expect-error A declared button the contributions leave out.
    PalettePlugin({});
    PalettePlugin({
      buttons: { toggle: { icon: null, onClick: noop } },
      // @ts-expect-error A contribution the manifest does not declare.
      provides: 1,
    });
    // @ts-expect-error The service has the declared type.
    EditorPlugin({ provides: { ready: "yes" } });
    PalettePlugin({
      buttons: { toggle: { icon: null, onClick: noop } },
      // @ts-expect-error A root the manifest does not declare.
      root: null,
    });
    PalettePlugin({
      buttons: { toggle: { icon: null, onClick: noop } },
      // @ts-expect-error An overlay without a declared root.
      overlay: true,
    });
    // @ts-expect-error A declared root the contributions leave out.
    RootPlugin({});
    RootPlugin({ root: null, overlay: false });

    expect(EditorPlugin(useEditorPlugin).manifest.access).toEqual({
      document: "read",
      editor: "read",
    });
  });

  it("types a button's command by the manifest's command keys", () => {
    const open = () => {};
    const plugin = CommandsPlugin({
      commands: { open: { run: open } },
      buttons: { open: { icon: null, command: "open" } },
    });
    // @ts-expect-error A declared command the contributions leave out.
    CommandsPlugin({ buttons: { open: { icon: null, onClick: noop } } });
    CommandsPlugin({
      commands: { open: { run: open } },
      // @ts-expect-error A command the manifest does not declare.
      buttons: { open: { icon: null, command: "close" } },
    });
    // @ts-expect-error A plugin without commands has no button commands.
    PalettePlugin({ buttons: { toggle: { icon: null, command: "x" } } });

    expect(pluginCommandId(plugin.manifest.id, "open")).toBe(
      "test.commands.open",
    );
  });

  it("requires what each declared menu item does: an action or a submenu, never both", () => {
    const MenuPlugin = definePetrinautPlugin({
      id: "test.menu-items",
      name: "Menu items",
      menuItems: { new: { label: "New" }, open: { label: "Open" } },
    });
    const run = () => {};
    const plugin = MenuPlugin({
      menuItems: {
        new: { run },
        open: { items: [{ id: "a", label: "A", detail: "Today", run }] },
      },
    });
    // @ts-expect-error The hook returns every declared item.
    MenuPlugin({ menuItems: { new: { run } } });
    // @ts-expect-error An item the manifest does not declare.
    MenuPlugin({ menuItems: { new: { run }, open: { run }, close: { run } } });
    // @ts-expect-error An item runs an action or opens a submenu.
    MenuPlugin({ menuItems: { new: { run }, open: { run, items: [] } } });
    definePetrinautPlugin({
      id: "test.menu-items",
      name: "Menu items",
      // @ts-expect-error A menu item's spec has a label and nothing else.
      menuItems: { new: { label: "New", icon: "plus" } },
    });

    expect(pluginMenuItemId(plugin.manifest.id, "open")).toBe(
      "test.menu-items.open",
    );
  });

  it("requires the read-only action's run exactly when the manifest declares the action", () => {
    const run = () => {};
    const useNoticePlugin: PluginHook<typeof NoticePlugin> = () => ({
      readOnlyAction: { run },
    });
    const plugin = NoticePlugin(useNoticePlugin);
    // @ts-expect-error A declared read-only action the contributions leave out.
    NoticePlugin({});
    PalettePlugin({
      buttons: { toggle: { icon: null, onClick: noop } },
      // @ts-expect-error A read-only action the manifest does not declare.
      readOnlyAction: { run },
    });
    // @ts-expect-error The hook gives what the action does, not its label.
    NoticePlugin({ readOnlyAction: { label: "Copy" } });
    definePetrinautPlugin({
      id: "test.unlabelled",
      name: "Unlabelled",
      // @ts-expect-error The manifest gives the action's label.
      readOnlyAction: {},
    });

    expect(plugin[pluginRuntime].hook(undefined as never)).toEqual({
      readOnlyAction: { run },
    });
  });

  it("requires the assistant's content exactly when the manifest declares an assistant", () => {
    const content = "Transcript";
    const plugin = AssistantPlugin({ assistant: { content } });
    // @ts-expect-error A declared assistant the contributions leave out.
    AssistantPlugin({});
    // @ts-expect-error An assistant without its content.
    AssistantPlugin({ assistant: {} });
    PalettePlugin({
      buttons: { toggle: { icon: null, onClick: noop } },
      // @ts-expect-error An assistant the manifest does not declare.
      assistant: { content },
    });

    expect(plugin[pluginRuntime].hook(undefined as never)).toEqual({
      assistant: { content },
    });
  });

  it("requires the visualizer exactly when the manifest declares one, whatever its code compiles to", () => {
    const visualizer = defineVisualizer({
      compile: (code) => ({ ok: true, compiled: { crates: code.length } }),
      // What `draw` is given is typed from what `compile` made.
      mount: () => (frame) => {
        frame.compiled.crates satisfies number;
      },
    });
    const plugin = DrawingPlugin({ visualizer });
    // @ts-expect-error A declared visualizer the contributions leave out.
    DrawingPlugin({});
    PalettePlugin({
      buttons: { toggle: { icon: null, onClick: noop } },
      // @ts-expect-error A visualizer the manifest does not declare.
      visualizer,
    });

    expect(plugin[pluginRuntime].hook(undefined as never)).toEqual({
      visualizer,
    });
  });

  it("requires a bottom panel view's content exactly when the manifest declares the view", () => {
    const NotesPlugin = definePetrinautPlugin({
      id: "test.notes",
      name: "Notes",
      bottomPanelViews: { notes: { title: "Notes" } },
    });
    const content = "Nothing noted";
    const plugin = NotesPlugin({
      bottomPanelViews: { notes: { content, when: false } },
    });
    // @ts-expect-error A declared view the contributions leave out.
    NotesPlugin({});
    // @ts-expect-error A view without its content.
    NotesPlugin({ bottomPanelViews: { notes: {} } });
    PalettePlugin({
      buttons: { toggle: { icon: null, onClick: noop } },
      // @ts-expect-error A view the manifest does not declare.
      bottomPanelViews: { notes: { content } },
    });

    expect(plugin[pluginRuntime].hook(undefined as never)).toEqual({
      bottomPanelViews: { notes: { content, when: false } },
    });
  });

  it("types a window's parameters, to open and to draw, from the manifest's spec", () => {
    const ReaderPlugin = definePetrinautPlugin({
      id: "test.reader",
      name: "Reader",
      access: { windows: "write" },
      windowKinds: {
        reading: {
          title: "Reading",
          params: { experimentIds: "string[]", page: "number" },
        },
      },
    });
    const calls = (api: PluginApi<typeof ReaderPlugin>) => {
      api.windows.open("reading", { experimentIds: ["a"], page: 1 });
      api.windows.open("petrinaut.experiment", { experimentId: "a" });
      // @ts-expect-error A parameter of another type.
      api.windows.open("reading", { experimentIds: ["a"], page: "1" });
      // @ts-expect-error A kind the manifest does not declare.
      api.windows.open("notes", {});
      // @ts-expect-error A parameter of the editor's kind left out.
      api.windows.open("petrinaut.experiment-card", { experimentId: "a" });
      const opened = api.windows.open("reading", {
        experimentIds: ["a"],
        page: 1,
      });
      return opened.applied ? opened.value.params.page.toFixed() : null;
    };
    // A component that opens the editor's windows takes any plugin's `open`.
    const editorOnly = (api: PluginApi<typeof ReaderPlugin>) =>
      api.windows satisfies Pick<PluginWindows, "open" | "close">;
    const render = ({
      experimentIds,
      page,
    }: {
      experimentIds: readonly string[];
      page: number;
    }) => `${experimentIds.join()} ${page}`;
    const plugin = ReaderPlugin({ windowKinds: { reading: { render } } });
    // @ts-expect-error A declared kind the contributions leave out.
    ReaderPlugin({});
    // @ts-expect-error Without `windows` in `access` there is no `windows`.
    const without = (api: PluginApi<typeof PalettePlugin>) => api.windows;

    expect(plugin[pluginRuntime].hook(undefined as never)).toEqual({
      windowKinds: { reading: { render } },
    });
    expect([calls, editorOnly, without]).toHaveLength(3);
  });

  it("refuses window kinds the plugin could not open", () => {
    const manifest = {
      id: "test.reader",
      name: "Reader",
      windowKinds: { reading: { title: "Reading", params: {} } },
    } as const;

    expect(() =>
      // @ts-expect-error No `access: { windows: "write" }`.
      definePetrinautPlugin(manifest),
    ).toThrow(
      'Plugin "test.reader" declares window kinds and cannot open them. Add `access: { windows: "write" }` to its manifest.',
    );
    expect(() =>
      // @ts-expect-error Reading the windows opens none.
      definePetrinautPlugin({ ...manifest, access: { windows: "read" } }),
    ).toThrow("cannot open them");
    expect(() =>
      definePetrinautPlugin({ ...manifest, access: { windows: "write" } }),
    ).not.toThrow();
  });

  it("returns the plugin directly when given the implementation", () => {
    const contributions = { buttons: { help: { icon: null, onClick: noop } } };
    const manifest = {
      id: "test.direct",
      name: "Direct",
      buttons: { help: { label: "Help", place: "top-bar-end" } },
    } as const;
    const first = definePetrinautPlugin(manifest, contributions);
    const second = definePetrinautPlugin(manifest, contributions);
    const id: "test.direct" = first.manifest.id;

    expect(id).toBe("test.direct");
    expect(first.manifest).toBe(manifest);
    expect(first[pluginRuntime].hook(undefined as never)).toBe(contributions);
    expect(first[pluginRuntime].hostKey).not.toBe(
      second[pluginRuntime].hostKey,
    );
  });

  it("types an inline hook's api and the contributions in the direct form", () => {
    definePetrinautPlugin(
      {
        id: "test.direct-editor",
        name: "Direct editor",
        access: { document: "read", editor: "read" },
        settings: {
          mode: {
            type: "enum",
            options: ["a", "b"],
            default: "a",
            label: "Mode",
          },
        },
        provides: pluginService<{ ready: boolean }>(),
      },
      (api) => {
        const mode: "a" | "b" = api.settings.get("mode");
        // @ts-expect-error A value outside an enum's options.
        api.settings.set("mode", "c");
        // @ts-expect-error A reader has no edits.
        void api.document.edit;
        // @ts-expect-error An undeclared family is absent.
        void api.experiments;

        return { provides: { ready: mode === "a" } };
      },
    );

    const help = {
      id: "test.direct-help",
      name: "Help",
      commands: { open: { label: "Open" } },
      buttons: { help: { label: "Help", place: "top-bar-end" } },
    } as const;
    const open = { run: () => {} };
    definePetrinautPlugin(help, (api) => ({
      commands: {
        open: { run: () => api.notifications.add({ message: "Open" }) },
      },
      buttons: { help: { icon: null, command: "open" } },
    }));
    definePetrinautPlugin(
      {
        id: "test.direct-status",
        name: "Status",
        provides: pluginService<{ status: "idle" | "busy" }>(),
      },
      (api) => {
        void api.notifications;
        return { provides: { status: "idle" } };
      },
    );
    // @ts-expect-error A declared button the contributions leave out.
    definePetrinautPlugin(help, { commands: { open } });
    definePetrinautPlugin(help, {
      commands: { open },
      buttons: { help: { icon: null, onClick: noop } },
      // @ts-expect-error A contribution the manifest does not declare.
      provides: 1,
    });
    definePetrinautPlugin(help, {
      commands: { open },
      // @ts-expect-error A command the manifest does not declare.
      buttons: { help: { icon: null, command: "close" } },
    });
    definePetrinautPlugin(
      { id: "test.direct-root", name: "Root", root: true },
      // @ts-expect-error The hook returns a contribution the manifest does not declare.
      () => ({ root: null, provides: 1 }),
    );
  });

  it("rejects a manifest key it does not know, at any depth", () => {
    definePetrinautPlugin({
      id: "test.typos",
      name: "Typos",
      // @ts-expect-error A misspelt manifest key.
      comands: { open: { label: "Open" } },
    });
    definePetrinautPlugin({
      id: "test.typos",
      name: "Typos",
      // @ts-expect-error A misspelt access family.
      access: { documnt: "read" },
    });
    definePetrinautPlugin({
      id: "test.typos",
      name: "Typos",
      buttons: {
        // @ts-expect-error A misspelt button key.
        help: { label: "Help", place: "top-bar-end", tooltp: "Help" },
      },
    });
    definePetrinautPlugin({
      id: "test.typos",
      name: "Typos",
      commands: {
        // @ts-expect-error A misspelt command key.
        open: { label: "Open", shortcuts: "mod+o" },
      },
    });
    definePetrinautPlugin({
      id: "test.typos",
      name: "Typos",
      settings: {
        // @ts-expect-error A misspelt setting key.
        on: { type: "boolean", default: true, label: "On", sectoin: "labs" },
      },
    });
    definePetrinautPlugin({
      id: "test.typos",
      name: "Typos",
      // @ts-expect-error A misspelt top-bar item key.
      topBarItems: { status: { place: "top-bar-end", lable: "Status" } },
    });
    definePetrinautPlugin({
      id: "test.typos",
      name: "Typos",
      // @ts-expect-error A misspelt bottom panel view key.
      bottomPanelViews: { log: { title: "Log", tooltp: "What ran" } },
    });
  });

  it("reserves the editor's command ids", () => {
    expect(() =>
      // @ts-expect-error An id starting "petrinaut." is reserved.
      definePetrinautPlugin({ id: "petrinaut.edit", name: "Edit" }),
    ).toThrow('Plugin id "petrinaut.edit" is reserved.');
    // Only the dot makes the id the editor's.
    definePetrinautPlugin({ id: "petrinauts.tools", name: "Tools" });
  });

  it("takes an id of names joined by dots, and nothing else", () => {
    definePetrinautPlugin({ id: "test.run-summary", name: "Two names" });
    definePetrinautPlugin({ id: "com.example.v2.a", name: "Four names" });

    const refused = (id: string) =>
      expect(() => definePetrinautPlugin({ id, name: "Refused" })).toThrow(
        `Plugin id "${id}" is not two or more names joined by dots`,
      );
    refused("test");
    refused("");
    refused("test.");
    refused(".test");
    refused("test..summary");
    refused("Test.summary");
    refused("test.runSummary");
    refused("test.run_summary");
    refused("test.run summary");
    refused("test.2d");
    refused("test.-summary");
    refused("test.summary-");
    refused("test.résumé");
    refused("test.summary\n");
  });

  it("types an id by the same rule", () => {
    const refused = (define: () => unknown) => expect(define).toThrow();
    // @ts-expect-error One name alone.
    refused(() => definePetrinautPlugin({ id: "test", name: "" }));
    // @ts-expect-error An empty name.
    refused(() => definePetrinautPlugin({ id: "test.", name: "" }));
    // @ts-expect-error A capital.
    refused(() => definePetrinautPlugin({ id: "test.runSummary", name: "" }));
    // @ts-expect-error An underscore.
    refused(() => definePetrinautPlugin({ id: "test.run_summary", name: "" }));
    // @ts-expect-error A digit first.
    refused(() => definePetrinautPlugin({ id: "test.2d", name: "" }));
    // @ts-expect-error A hyphen last.
    refused(() => definePetrinautPlugin({ id: "test.summary-", name: "" }));
    // @ts-expect-error A capital in the first name.
    refused(() => definePetrinautPlugin({ id: "Test.summary", name: "" }));
  });

  it("takes one name for a command, a menu item, a bottom panel view and a window kind", () => {
    definePetrinautPlugin({
      id: "test.names",
      name: "Names",
      access: { windows: "write" },
      commands: { "show-log": { label: "Show the log" } },
      menuItems: { "load-example": { label: "Load example" } },
      bottomPanelViews: { "event-log": { title: "Log" } },
      windowKinds: { "log-entry": { title: "Entry", params: {} } },
    });

    expect(() =>
      definePetrinautPlugin({
        id: "test.names",
        name: "Names",
        // @ts-expect-error A command key with a dot.
        commands: { "a.b": { label: "A" } },
      }),
    ).toThrow('Plugin "test.names" command "a.b" is not a name');
    expect(() =>
      definePetrinautPlugin({
        id: "test.names",
        name: "Names",
        // @ts-expect-error A command key with a capital.
        commands: { showLog: { label: "Show the log" } },
      }),
    ).toThrow('Plugin "test.names" command "showLog" is not a name');
    expect(() =>
      definePetrinautPlugin({
        id: "test.names",
        name: "Names",
        // @ts-expect-error A menu item key with a dot.
        menuItems: { "a.b": { label: "A" } },
      }),
    ).toThrow('Plugin "test.names" menu item "a.b" is not a name');
    expect(() =>
      definePetrinautPlugin({
        id: "test.names",
        name: "Names",
        // @ts-expect-error A menu item key with a capital.
        menuItems: { loadExample: { label: "Load example" } },
      }),
    ).toThrow('Plugin "test.names" menu item "loadExample" is not a name');
    expect(() =>
      definePetrinautPlugin({
        id: "test.names",
        name: "Names",
        // @ts-expect-error A view key with a dot.
        bottomPanelViews: { "a.b": { title: "A" } },
      }),
    ).toThrow('Plugin "test.names" bottom panel view "a.b" is not a name');
    expect(() =>
      definePetrinautPlugin({
        id: "test.names",
        name: "Names",
        // @ts-expect-error A number for a command key.
        commands: { 1: { label: "Run" } },
      }),
    ).toThrow('Plugin "test.names" command "1" is not a name');
    expect(() =>
      definePetrinautPlugin({
        id: "test.names",
        name: "Names",
        // @ts-expect-error A number for a view key.
        bottomPanelViews: { 1: { title: "A" } },
      }),
    ).toThrow('Plugin "test.names" bottom panel view "1" is not a name');
    expect(() =>
      definePetrinautPlugin({
        id: "test.names",
        name: "Names",
        access: { windows: "write" },
        // @ts-expect-error A window kind with a capital.
        windowKinds: { logEntry: { title: "Entry", params: {} } },
      }),
    ).toThrow('Plugin "test.names" window kind "logEntry" is not a name');
  });

  it("takes a window parameter of a type it knows", () => {
    expect(() =>
      definePetrinautPlugin({
        id: "test.params",
        name: "Params",
        access: { windows: "write" },
        windowKinds: {
          // @ts-expect-error A type that is none of the list.
          "log-entry": { title: "Entry", params: { page: "int" } },
        },
      }),
    ).toThrow(
      'Plugin "test.params" window kind "log-entry" parameter "page" has the type "int", which is not one of "string", "number", "boolean", "string[]", "experiment".',
    );
    expect(() =>
      definePetrinautPlugin({
        id: "test.params",
        name: "Params",
        access: { windows: "write" },
        windowKinds: {
          // @ts-expect-error A name that every object inherits.
          "log-entry": { title: "Entry", params: { page: "toString" } },
        },
      }),
    ).toThrow('parameter "page" has the type "toString"');
  });

  it("keeps an enum setting's default among its options", () => {
    expect(() =>
      definePetrinautPlugin({
        id: "test.enum",
        name: "Enum",
        settings: {
          mode: {
            type: "enum",
            options: ["a", "b"],
            // @ts-expect-error A default outside the options.
            default: "c",
            label: "Mode",
          },
        },
      }),
    ).toThrow('Plugin "test.enum" setting "mode" defaults to "c"');
    expect(() =>
      definePetrinautPlugin({
        id: "test.enum",
        name: "Enum",
        settings: {
          // @ts-expect-error Empty options.
          mode: { type: "enum", options: [], default: "a", label: "Mode" },
        },
      }),
    ).toThrow('Plugin "test.enum" setting "mode" defaults to "a"');
  });

  it("refuses a manifest widened to its base type", () => {
    const widened: PetrinautPluginManifest = {
      id: "test.widened",
      name: "Widened",
      access: { document: "read" },
    };
    const kept = {
      id: "test.kept",
      name: "Kept",
      access: { document: "read" },
    } as const satisfies PetrinautPluginManifest;

    // @ts-expect-error The manifest has lost its literal keys.
    definePetrinautPlugin(widened);
    definePetrinautPlugin(kept)((api) => {
      void api.document.net;

      return {};
    });
  });

  it("takes a service type only from pluginService", () => {
    definePetrinautPlugin({
      id: "test.service",
      name: "Service",
      // @ts-expect-error An object that is not a service type.
      provides: {},
    });
  });

  it("requires an action on every button", () => {
    // @ts-expect-error A button with no onClick, command or ref.
    PalettePlugin({ buttons: { toggle: { icon: null } } });
    PalettePlugin({ buttons: { toggle: { icon: null, ref: noop } } });
    CommandsPlugin({
      commands: { open: { run: noop } },
      buttons: { open: { icon: null, command: "open" } },
    });
  });

  it("types settings from the manifest, and gives none without them", () => {
    const PlainPlugin = definePetrinautPlugin({
      id: "test.plain",
      name: "Plain",
    });
    const usePlainPlugin: PluginHook<typeof PlainPlugin> = (api) => {
      // @ts-expect-error A plugin without settings has no settings api.
      void api.settings;

      return {};
    };
    const useEditorPlugin: PluginHook<typeof EditorPlugin> = (api) => {
      // @ts-expect-error A setting the manifest does not declare.
      api.settings.get("unknown");

      return { provides: { ready: true } };
    };

    void usePlainPlugin;
    void useEditorPlugin;
  });
});
