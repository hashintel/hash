/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";

import {
  createWrapper,
  emptySdcpn,
} from "../../../../../../../react/editing/editor-test-harness";
import {
  AddDifferentialEquationAction,
  AddParameterAction,
  AddTypeAction,
  AddVisualizerAction,
} from "./add-entity-actions";

afterEach(cleanup);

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
