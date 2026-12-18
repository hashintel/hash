import { animatedScenePlugin } from "../plugins/optional/animated-scene-plugin";
import { factoryLineNet } from "./factory-line-net";
import debrisUrl from "./models/satellites/debris.glb?url";
import earthUrl from "./models/satellites/earth.glb?url";
import marsUrl from "./models/satellites/mars.glb?url";
import moonUrl from "./models/satellites/moon.glb?url";
import satelliteUrl from "./models/satellites/satellite.glb?url";
import skyUrl from "./models/satellites/sky.glb?url";
import { PetrinautStoryProvider } from "./petrinaut-story-provider";
import { satellitesSceneNet } from "./satellites-scene-net";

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
 * The Satellite Launcher in 3D. Open the first visualizer of the left
 * sidebar's Visualizers section: the planet, the satellites, the debris and
 * the wrecks take the place of the canvas, each a model with its own
 * textures. Start a simulation, then press Orbit and drag the scene. The Moon
 * Orbit and Mars Orbit scenarios draw another body. The list has a second,
 * flat visualizer, and with none open the Timeline tab draws the picked one
 * beside its chart. Each place has a scene of its own tokens: hover the place
 * and press the eye.
 */
export const SatelliteLauncher: Story = {
  name: "Satellite launcher",
  args: {
    initialTitle: "Satellite Launcher in 3D",
    initialDefinition: satellitesSceneNet({
      earth: earthUrl,
      moon: moonUrl,
      mars: marsUrl,
      satellite: satelliteUrl,
      debris: debrisUrl,
      sky: skyUrl,
    }),
  },
};

/**
 * The Animated Factory Line, whose visualizer the Animated 3D scene plugin
 * draws. Open Factory floor in the left sidebar's Visualizers section and
 * start a simulation: a part travels from one station to the next when a
 * transition moves its token, a crate comes out of the packing table, and a
 * truck drives off with two of them. Drag the scene to turn it. In the
 * timeline, a move forward over one firing is animated; a jump over several,
 * or a move back, lands at once.
 */
export const FactoryLine: Story = {
  name: "Factory line",
  args: {
    initialTitle: "Animated Factory Line",
    initialDefinition: factoryLineNet(),
    plugins: [animatedScenePlugin],
  },
};
