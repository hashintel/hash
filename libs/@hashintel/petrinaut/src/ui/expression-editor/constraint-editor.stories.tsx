import { ExpressionPlayground } from "./story-playground";
import { epidemicModel } from "./story-presets";

import type { Meta, StoryObj } from "@storybook/react-vite";

/**
 * The editor of a constraint: one line that returns a condition, on one
 * instant or over a run. The lists on the left are the model it reads.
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

/** A condition on one instant is judged on the counts of the model. */
export const OneInstant: Story = {
  args: {
    preset: { model: epidemicModel, expression: "Infected.count < 400" },
  },
};

/** A constraint that reads a run is checked, and the row says how far it reads. */
export const Always: Story = {
  args: {
    preset: {
      model: epidemicModel,
      expression: "ALWAYS[0, 50](Infected.count < 400)",
    },
  },
};

/** Whenever the outbreak is large, it is small again within 30 time units. */
export const Response: Story = {
  args: {
    preset: {
      model: epidemicModel,
      expression:
        "ALWAYS(NOT Infected.count > 300 OR EVENTUALLY[0, 30](Infected.count < 150))",
    },
  },
};

/** The row gives what a run says of the constraint, in the words of who has the run. */
export const JudgedByARun: Story = {
  args: {
    preset: {
      model: epidemicModel,
      expression: "ALWAYS(Infected.count < 400)",
    },
    verdict: {
      state: "fails",
      lead: "Does not hold",
      rest: "on this run, first at 15.300 seconds",
    },
  },
};

export const Empty: Story = {
  args: { preset: { model: epidemicModel, expression: "" } },
};
