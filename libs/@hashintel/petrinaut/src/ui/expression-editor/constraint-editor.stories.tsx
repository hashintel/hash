import { ExpressionPlayground } from "./expression-editor/playground";
import { epidemicModel, simulateEpidemic } from "./expression-editor/presets";

import type { Meta, StoryObj } from "@storybook/react-vite";

/**
 * The editor of a constraint: one line that returns a condition, on one
 * instant or over a run. The lists on the left are the model it reads; the
 * sample run is computed from them, so changing a count or a rate changes
 * the verdict.
 */
const meta = {
  title: "Components/Expression editor/Constraint",
  component: ExpressionPlayground,
  parameters: { layout: "fullscreen" },
  args: { kind: "constraint", readOnly: false },
  argTypes: { kind: { control: false }, preset: { control: false } },
} satisfies Meta<typeof ExpressionPlayground>;

export default meta;

type Story = StoryObj<typeof meta>;

const epidemic = { model: epidemicModel, simulate: simulateEpidemic };

export const Always: Story = {
  args: {
    preset: { ...epidemic, expression: "ALWAYS(Infected.count < 400)" },
  },
};

/** Whenever the outbreak is large, it is small again within 30 time units. */
export const Response: Story = {
  args: {
    preset: {
      ...epidemic,
      expression:
        "ALWAYS(Infected.count > 300 => EVENTUALLY(Infected.count < 150, 0, 30))",
    },
  },
};

export const Until: Story = {
  args: {
    preset: {
      ...epidemic,
      expression: "UNTIL(Susceptible.count > 100, Recovered.count > 500)",
    },
  },
};

/** With no run to judge it on, a constraint that reads a run is checked and lowered only. */
export const WithoutARun: Story = {
  args: {
    preset: {
      model: epidemicModel,
      expression: "ALWAYS(Infected.count < 400, 0, 50)",
    },
  },
};

export const Empty: Story = {
  args: { preset: { ...epidemic, expression: "" } },
};
