import type { Place, SDCPN, Transition } from "@hashintel/petrinaut-core";

const place = (
  id: string,
  name: string,
  x: number,
  y: number,
  groupId?: string,
): Place => ({
  id,
  name,
  colorId: null,
  dynamicsEnabled: false,
  x,
  y,
  ...(groupId === undefined ? {} : { groupId }),
});

const transition = (
  id: string,
  name: string,
  x: number,
  y: number,
  inputs: string[],
  outputs: string[],
  groupId?: string,
): Transition => ({
  id,
  name,
  inputArcs: inputs.map((placeId) => ({
    placeId,
    weight: 1,
    type: "standard",
  })),
  outputArcs: outputs.map((placeId) => ({ placeId, weight: 1 })),
  lambdaType: "predicate",
  lambdaCode: "return true;",
  transitionKernelCode: "",
  x,
  y,
  ...(groupId === undefined ? {} : { groupId }),
});

/**
 * A workshop in three steps, drawn with groups: cutting, then an assembly
 * hall that holds two stations side by side, then shipping outside any group.
 *
 * Cutting
 * Assembly
 * ├── Station A
 * └── Station B
 */
export const groupedWorkshopNet: SDCPN = {
  groups: [
    { id: "g_cutting", name: "Cutting" },
    { id: "g_assembly", name: "Assembly" },
    { id: "g_station_a", name: "Station A", groupId: "g_assembly" },
    { id: "g_station_b", name: "Station B", groupId: "g_assembly" },
  ],
  places: [
    { ...place("p_orders", "Orders", 0, 200), showAsInitialState: true },
    place("p_cut_queue", "CutQueue", 480, 200, "g_cutting"),
    place("p_cut_parts", "CutParts", 960, 200, "g_cutting"),
    {
      ...place("p_workers", "Workers", 1440, 200, "g_assembly"),
      showAsInitialState: true,
    },
    place("p_built_a", "BuiltA", 1680, 60, "g_station_a"),
    place("p_built_b", "BuiltB", 1680, 340, "g_station_b"),
    place("p_finished", "Finished", 2200, 200),
    place("p_shipped", "Shipped", 2680, 200),
  ],
  transitions: [
    transition("t_release", "Release", 240, 200, ["p_orders"], ["p_cut_queue"]),
    transition(
      "t_cut",
      "Cut",
      720,
      200,
      ["p_cut_queue"],
      ["p_cut_parts"],
      "g_cutting",
    ),
    transition(
      "t_build_a",
      "Build A",
      1440,
      60,
      ["p_cut_parts", "p_workers"],
      ["p_built_a"],
      "g_station_a",
    ),
    transition(
      "t_check_a",
      "Check A",
      1920,
      60,
      ["p_built_a"],
      ["p_finished", "p_workers"],
      "g_station_a",
    ),
    transition(
      "t_build_b",
      "Build B",
      1440,
      340,
      ["p_cut_parts", "p_workers"],
      ["p_built_b"],
      "g_station_b",
    ),
    transition(
      "t_check_b",
      "Check B",
      1920,
      340,
      ["p_built_b"],
      ["p_finished", "p_workers"],
      "g_station_b",
    ),
    transition("t_ship", "Ship", 2440, 200, ["p_finished"], ["p_shipped"]),
  ],
  types: [],
  parameters: [],
  differentialEquations: [],
};
