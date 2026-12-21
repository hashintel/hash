/** @vitest-environment jsdom */
import { act, cleanup, screen } from "@testing-library/react";
import { use } from "react";
import { afterEach, describe, expect, it } from "vitest";

import { UserSettingsContext } from "../../react/state/user-settings-context";
import { definePetrinautPlugin } from "./define-petrinaut-plugin";
import { renderPlugins } from "./plugins-test-harness";
import {
  useVisualizerPlugin,
  useVisualizerPlugins,
  useVisualizerTemplate,
} from "./visualizer-plugins";

import type { PluginVisualizer } from "./plugin-visualizer";

const noop = () => {};

const compile: PluginVisualizer["compile"] = () => ({
  ok: true,
  program: null,
});
const mount: PluginVisualizer["mount"] = () => ({
  load: noop,
  update: noop,
  resize: noop,
  dispose: noop,
});

const visualizer: PluginVisualizer = {
  template: "return <Floor.Plan />;",
  compile,
  mount,
};
/** A visualizer that offers no code to start from. */
const bare: PluginVisualizer = { compile, mount };

const floor = definePetrinautPlugin(
  { id: "example.floor", name: "Floor plan", visualizer: true },
  { visualizer },
);
const sketch = definePetrinautPlugin(
  { id: "example.sketch", name: "Sketch", visualizer: true },
  { visualizer: bare },
);
const silent = definePetrinautPlugin(
  { id: "example.silent", name: "Silent" },
  {},
);

/** What the editor reads about the plugin a visualizer names, with a switch for that plugin. */
const Probe = ({ pluginId }: { pluginId: string }) => {
  const { setPluginEnabled } = use(UserSettingsContext);
  const listed = useVisualizerPlugins();
  const plugin = useVisualizerPlugin(pluginId);
  const template = useVisualizerTemplate(pluginId);

  return (
    <>
      <output>
        {JSON.stringify({
          listed,
          status: plugin.status,
          name: "name" in plugin ? plugin.name : undefined,
          draws: "visualizer" in plugin && plugin.visualizer === visualizer,
          template,
        })}
      </output>
      <button
        type="button"
        onClick={() => setPluginEnabled(pluginId, plugin.status === "off")}
      >
        switch
      </button>
    </>
  );
};

const read = () =>
  JSON.parse(screen.getByRole("status").textContent) as Record<string, unknown>;

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

describe("the plugins that draw visualizers", () => {
  it("lists the running ones in the host's order, each with the code a visualizer starts with", () => {
    renderPlugins([silent, floor, sketch], <Probe pluginId="example.floor" />);

    expect(read()).toEqual({
      listed: [
        {
          id: "example.floor",
          name: "Floor plan",
          template: "return <Floor.Plan />;",
        },
        { id: "example.sketch", name: "Sketch", template: "" },
      ],
      status: "running",
      name: "Floor plan",
      draws: true,
      template: "return <Floor.Plan />;",
    });
  });

  it("says where the plugin a visualizer names stands when it does not draw", () => {
    const { rerender } = renderPlugins(
      [silent, floor],
      <Probe pluginId="example.gone" />,
    );
    expect(read()).toMatchObject({ status: "missing", draws: false });

    rerender(undefined, <Probe pluginId="example.silent" />);
    expect(read()).toMatchObject({ status: "none", name: "Silent" });

    rerender(undefined, <Probe pluginId="example.floor" />);
    act(() => screen.getByRole("button").click());
    expect(read()).toEqual({
      listed: [],
      status: "off",
      name: "Floor plan",
      draws: false,
    });

    act(() => screen.getByRole("button").click());
    expect(read()).toMatchObject({ status: "running", draws: true });
  });
});
