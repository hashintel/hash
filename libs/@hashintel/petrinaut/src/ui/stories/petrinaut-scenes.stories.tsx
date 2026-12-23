import { animatedScenePlugin } from "../plugins/optional/animated-scene-plugin";
import { factoryLineNet } from "./factory-line-net";
import { PetrinautStoryProvider } from "./petrinaut-story-provider";

import type { Meta, StoryObj } from "@storybook/react-vite";

/** Nets whose visualizer is a 3D scene. */
const meta = {
  title: "Editor/3D scenes",
  component: PetrinautStoryProvider,
  parameters: { layout: "fullscreen" },
  args: { hideNetManagementControls: "all" },
} satisfies Meta<typeof PetrinautStoryProvider>;

export default meta;

type Story = StoryObj<typeof meta>;

/**
 * The Animated Factory Line, whose visualizer the Animated 3D scene plugin
 * draws. Open FactoryFloor in the Visualizers group of the left sidebar and
 * start a simulation: a part travels from one station to the next when a
 * transition moves its token, a crate comes out of the packing table, and a
 * truck drives off with two of them. Drag the scene to turn it. Play and a
 * step forward are animated. A scrub, a pause and a step back land at once.
 */
export const FactoryLine: Story = {
  name: "Factory line",
  args: {
    initialTitle: "Animated Factory Line",
    initialDefinition: factoryLineNet(),
    plugins: [animatedScenePlugin],
  },
};
