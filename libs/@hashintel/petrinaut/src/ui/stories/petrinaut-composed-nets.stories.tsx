import machineUrl from "./models/machine.glb?url";
import { PetrinautStoryProvider } from "./petrinaut-story-provider";
import {
  fusedLineNet,
  interfacedLineNet,
  manyPortsNet,
  sceneLineNet,
  visualizedLineNet,
} from "./story-nets";

import type { Meta, StoryObj } from "@storybook/react-vite";

/** Nets built from components, which none of Core's examples is. */
const meta = {
  title: "Editor/Composed nets",
  component: PetrinautStoryProvider,
  parameters: { layout: "fullscreen" },
  args: { hideNetManagementControls: "all" },
} satisfies Meta<typeof PetrinautStoryProvider>;

export default meta;

type Story = StoryObj<typeof meta>;

export const PlaceFusion: Story = {
  name: "Place fusion",
  args: { initialTitle: "Fused line", initialDefinition: fusedLineNet },
};

export const Interfaces: Story = {
  args: {
    initialTitle: "Interfaced line",
    initialDefinition: interfacedLineNet,
  },
};

/**
 * Visualizers at each level: the Visualizers section of the left sidebar
 * lists the root net's two, and each station's card draws the Station
 * component's over that instance's own state. Open one to edit it and see it
 * in place of the canvas. Start a simulation to see them move: with none
 * open, the Timeline tab draws the picked one beside its chart.
 */
export const NetVisualizers: Story = {
  name: "Net visualizers",
  args: {
    initialTitle: "Visualized line",
    initialDefinition: visualizedLineNet,
  },
};

/**
 * The same two levels with a 3D visualizer first in each list, ahead of the
 * flat ones: it returns a `<Visualizer.Scene>` of solids, labels and one
 * model, the machine, which both scenes load from a file of this package.
 * Open one from the Visualizers section of the left sidebar, press Orbit,
 * then drag the scene.
 */
export const SceneVisualizers: Story = {
  name: "3D visualizers",
  args: {
    initialTitle: "Visualized line in 3D",
    initialDefinition: sceneLineNet(machineUrl),
  },
};

export const ManyPorts: Story = {
  name: "Many ports",
  args: { initialTitle: "Assembly cell", initialDefinition: manyPortsNet },
};
