/** @vitest-environment jsdom */
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { use } from "react";
import { afterEach, expect, it, vi } from "vitest";

import { checkEntityNames, type SDCPN } from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../../../../../../../react/document/active-net-context";
import { EditorContext } from "../../../../../../../react/state/editor-context";
import { EntityNameDiagnostics } from "./entity-name-diagnostics";

import type { PropsWithChildren } from "react";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const setActiveComponentId = vi.fn();
const selectItem = vi.fn();
const clearSelection = vi.fn();

const place = (id: string, name: string) => ({
  id,
  name,
  colorId: null,
  dynamicsEnabled: false,
  x: 0,
  y: 0,
});

const sdcpn: SDCPN = {
  places: [],
  transitions: [],
  types: [],
  differentialEquations: [],
  parameters: [],
  metrics: [{ id: "metric-1", name: "queue length", code: "return 0;" }],
  components: [
    {
      id: "stage",
      name: "Stage",
      places: [place("stage-in", "In"), place("stage-buffer", "In")],
      transitions: [],
      types: [],
      differentialEquations: [],
      parameters: [],
    },
    {
      id: "spare",
      name: "spare stage",
      places: [],
      transitions: [],
      types: [],
      differentialEquations: [],
      parameters: [],
    },
  ],
};

const Harness = ({ children }: PropsWithChildren) => (
  <EditorContext value={{ ...use(EditorContext), selectItem, clearSelection }}>
    <ActiveNetContext
      value={{ ...use(ActiveNetContext), setActiveComponentId }}
    >
      {children}
    </ActiveNetContext>
  </EditorContext>
);

const renderGroup = () =>
  render(
    <Harness>
      <EntityNameDiagnostics problems={checkEntityNames(sdcpn)} />
    </Harness>,
  );

it("lists each entity whose name cannot stand, as an error", () => {
  renderGroup();

  expect(screen.getByText("Names")).toBeTruthy();
  expect(
    screen.getAllByText(
      /shares its name with another place of component Stage/,
    ),
  ).toHaveLength(2);
  expect(
    screen.getByText(/Component `spare stage` of the document/),
  ).toBeTruthy();
});

it("opens the net of an entity and selects it", () => {
  renderGroup();

  fireEvent.click(
    screen.getAllByRole("button", { name: /Place `In` shares its name/ })[1]!,
  );

  expect(setActiveComponentId).toHaveBeenCalledWith("stage");
  expect(selectItem).toHaveBeenCalledWith({
    type: "place",
    id: "stage-buffer",
  });
});

it("opens the net of a component with nothing selected", () => {
  renderGroup();

  fireEvent.click(
    screen.getByRole("button", { name: /Component `spare stage`/ }),
  );

  expect(setActiveComponentId).toHaveBeenCalledWith("spare");
  expect(selectItem).not.toHaveBeenCalled();
  expect(clearSelection).toHaveBeenCalledOnce();
});

it("shows a metric's problem as text, with nothing to click", () => {
  renderGroup();

  expect(screen.getByText(/Metric `queue length` of the net/)).toBeTruthy();
  expect(
    screen.queryByRole("button", { name: /Metric `queue length`/ }),
  ).toBeNull();
});
