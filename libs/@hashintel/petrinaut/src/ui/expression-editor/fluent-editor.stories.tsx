import { ExpressionPlayground } from "./expression-editor/playground";
import {
  epidemicModel,
  serviceModel,
  simulateEpidemic,
} from "./expression-editor/presets";

import type { Meta, StoryObj } from "@storybook/react-vite";

/**
 * The same editor in the fluent style: what works on a list is a method of
 * it, as TypeScript writes it, and an attribute of the token at hand is
 * still `.name`. It reads into the same tree as a formula, so the two lower
 * to the same metric function.
 */
const meta = {
  title: "Components/Expression editor/Fluent",
  component: ExpressionPlayground,
  parameters: { layout: "fullscreen" },
  args: { kind: "metric", dialect: "fluent", readOnly: false },
  argTypes: {
    kind: { control: false },
    dialect: { control: false },
    preset: { control: false },
  },
} satisfies Meta<typeof ExpressionPlayground>;

export default meta;

type Story = StoryObj<typeof meta>;

export const FilterThenAggregate: Story = {
  args: {
    preset: {
      model: serviceModel,
      self: "Weighted backlog",
      expression: "Queue.filter(!.urgent).sum(.wait * .priority)",
    },
  },
};

/** `reduce` builds a number token by token: `acc` is the result so far, which starts as the last argument. */
export const Reduce: Story = {
  args: {
    preset: {
      model: serviceModel,
      self: "Longest wait",
      expression: "Queue.reduce(max(acc, .wait), 0)",
    },
  },
};

/**
 * A function that names its token is still read, for the one thing `.name`
 * cannot say: a function inside another reading the token of the one around.
 */
export const TokenOfTheFunctionAround: Story = {
  args: {
    preset: {
      model: serviceModel,
      self: "Outranked pairs",
      expression:
        "Queue.sum(token => Queue.filter(other => other.priority > token.priority).count)",
    },
  },
};

/** An attribute without its dot is an error, with the fix that adds it. */
export const AttributeWithoutItsDot: Story = {
  args: {
    preset: {
      model: serviceModel,
      self: "Total wait",
      expression: "Queue.sum(wait)",
    },
  },
};

/** A constraint in the same style: the functions that read a run stay functions. */
export const Constraint: Story = {
  args: {
    kind: "constraint",
    preset: {
      model: epidemicModel,
      simulate: simulateEpidemic,
      expression:
        "always(Infected.count > 300 => eventually(Infected.count < 150, 0, 30))",
    },
  },
};
