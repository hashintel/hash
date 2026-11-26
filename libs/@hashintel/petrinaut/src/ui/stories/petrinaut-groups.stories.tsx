import { PetrinautStoryProvider } from "./petrinaut-story-provider";
import { groupedWorkshopNet } from "./story-grouped-net";

import type { Meta, StoryObj } from "@storybook/react-vite";

/** Nets whose nodes are arranged in groups, which none of Core's examples is. */
const meta = {
  title: "Editor/Groups",
  component: PetrinautStoryProvider,
  parameters: { layout: "fullscreen" },
  args: { hideNetManagementControls: "all" },
} satisfies Meta<typeof PetrinautStoryProvider>;

export default meta;

type Story = StoryObj<typeof meta>;

export const NestedGroups: Story = {
  name: "Nested groups",
  args: { initialTitle: "Workshop", initialDefinition: groupedWorkshopNet },
};
