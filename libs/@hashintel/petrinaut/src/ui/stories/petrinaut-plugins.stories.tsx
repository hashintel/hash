import { sirModel } from "@hashintel/petrinaut-core/examples";

import { PetrinautStoryProvider } from "./petrinaut-story-provider";
import {
  contributingPlugins,
  echoAssistantPlugin,
  tourPlugin,
  transitionsPlugin,
  writingAssistantPlugin,
} from "./story-plugins";

import type { Meta, StoryObj } from "@storybook/react-vite";

const meta = {
  title: "Editor/Plugins",
  component: PetrinautStoryProvider,
  parameters: { layout: "fullscreen" },
  args: {
    initialTitle: sirModel.title,
    initialDefinition: sirModel.petriNetDefinition,
  },
} satisfies Meta<typeof PetrinautStoryProvider>;

export default meta;

type Story = StoryObj<typeof meta>;

/** Two plugins: see them in User settings → Plugins, and their setting under Viewport. */
export const Contributions: Story = {
  args: { plugins: contributingPlugins },
};

/**
 * Objects highlighted by a plugin: open the Transitions tab of the bottom
 * panel, and point at a transition to see it with its places.
 */
export const Highlight: Story = {
  args: { plugins: [transitionsPlugin] },
};

/** A tour started by a plugin: press "Show me around" in the top bar. */
export const NetTour: Story = {
  args: { plugins: [tourPlugin] },
};

/** An assistant from a plugin: its content and title bar in the editor's panel. */
export const Assistant: Story = {
  args: { plugins: [echoAssistantPlugin] },
};

/**
 * An assistant that writes code: select a transition, and "Write with the
 * assistant" under "More options" of a code section opens the request line.
 */
export const AssistantWritesCode: Story = {
  args: { plugins: [writingAssistantPlugin] },
};
