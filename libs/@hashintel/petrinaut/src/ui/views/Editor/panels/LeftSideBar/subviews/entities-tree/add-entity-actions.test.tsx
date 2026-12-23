/** @vitest-environment jsdom */
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

import {
  createWrapper,
  emptySdcpn,
} from "../../../../../../../react/editing/editor-test-harness";
import { definePetrinautPlugin } from "../../../../../../plugins/define-petrinaut-plugin";
import { defineVisualizer } from "../../../../../../plugins/plugin-visualizer";
import { renderPlugins } from "../../../../../../plugins/plugins-test-harness";
import {
  AddDifferentialEquationAction,
  AddParameterAction,
  AddTypeAction,
  AddVisualizerAction,
} from "./add-entity-actions";

afterEach(() => {
  cleanup();
  window.localStorage.clear();
});

it("adds each entity under the first name nothing in the net has", () => {
  const { Wrapper, instance } = createWrapper({
    sdcpn: {
      ...emptySdcpn,
      // A place has the name the first token type would take.
      places: [
        {
          id: "place",
          name: "Type1",
          colorId: null,
          dynamicsEnabled: false,
          x: 0,
          y: 0,
        },
      ],
    },
  });
  render(
    <Wrapper>
      <AddTypeAction />
      <AddDifferentialEquationAction />
      <AddParameterAction />
      <AddVisualizerAction />
    </Wrapper>,
  );
  const click = (name: string) =>
    fireEvent.click(screen.getByRole("button", { name }));

  click("Add token type");
  click("Add token type");
  click("Add differential equation");
  click("Add parameter");
  click("Add parameter");
  click("Add visualizer");

  const net = instance.definition.get();
  expect(net.types.map(({ name }) => name)).toEqual(["Type2", "Type3"]);
  expect(net.differentialEquations.map(({ name }) => name)).toEqual([
    "Equation1",
  ]);
  expect(net.parameters.map(({ name }) => name)).toEqual([
    "parameter_1",
    "parameter_2",
  ]);
  expect(net.visualizers?.map(({ name }) => name)).toEqual(["Visualizer1"]);
});

it("asks who draws a new visualizer where a plugin draws them", async () => {
  const floor = definePetrinautPlugin(
    { id: "example.floor", name: "Floor plan", visualizer: true },
    {
      visualizer: defineVisualizer({
        compile: () => ({ ok: true, compiled: null }),
        mount: () => () => {},
      }),
    },
  );
  const { instance } = renderPlugins([floor], <AddVisualizerAction />);
  const choose = async (name: string) => {
    fireEvent.click(screen.getByRole("button", { name: "Add visualizer" }));
    fireEvent.click(await screen.findByRole("menuitem", { name }));
  };
  const added = () => instance.definition.get().visualizers ?? [];

  await choose("Drawn by Floor plan");
  await waitFor(() => expect(added()).toHaveLength(1));
  await choose("Drawn by the editor");
  await waitFor(() => expect(added()).toHaveLength(2));

  expect(added()[0]).toMatchObject({ plugin: "example.floor", code: "" });
  expect(added()[1]?.plugin).toBeUndefined();
  expect(added()[1]?.code).not.toBe("");
});
