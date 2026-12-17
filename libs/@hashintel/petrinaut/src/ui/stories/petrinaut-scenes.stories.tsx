import { handoffSceneId, handoffSceneNet } from "./handoff-scene-net";
import debrisUrl from "./models/satellites/debris.glb?url";
import earthUrl from "./models/satellites/earth.glb?url";
import marsUrl from "./models/satellites/mars.glb?url";
import moonUrl from "./models/satellites/moon.glb?url";
import satelliteUrl from "./models/satellites/satellite.glb?url";
import skyUrl from "./models/satellites/sky.glb?url";
import { PetrinautStoryProvider } from "./petrinaut-story-provider";
import { satellitesSceneNet } from "./satellites-scene-net";

import type { Meta, StoryObj } from "@storybook/react-vite";

/** Nets whose visualizer is a 3D scene of models loaded from files of this package. */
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
 * Three machines that hand numbered boxes on, opened on its scene. Start a
 * simulation: a box glides from one machine to the next when a transition
 * moves its token, because the scene keys each box by the token's UUID.
 * Machine B hands a box on quickly, so a box is often sent on to C before it
 * has arrived at B. Raise the speed and the glide shortens with it. Drag the
 * timeline, or step from firing to firing, and the boxes are where that
 * moment has them, with no glide. Switching Animations off in the user
 * settings draws every frame that way.
 */
export const ThreeMachineHandoff: Story = {
  name: "Three-machine handoff",
  args: {
    initialTitle: "Three-machine handoff",
    initialDefinition: handoffSceneNet,
    initialNavigation: {
      selection: [{ type: "visualizer", id: handoffSceneId }],
    },
  },
};
