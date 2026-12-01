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

/** A place is the list of its tokens, and `.count` is how many it holds. */
export const Counting: Story = {
  args: {
    preset: {
      model: epidemicModel,
      self: "Infected share",
      expression:
        "ratio(Infected.count, Susceptible.count + Infected.count + Recovered.count)",
    },
  },
};

/** A method is given what to compute for each token: `.wait` is the wait of the token at hand. */
export const TokenAttributes: Story = {
  args: {
    preset: {
      model: serviceModel,
      self: "Average wait",
      expression: "Queue.average(.wait)",
    },
  },
};

/** `filter` gives a list again, so `.count` and the other methods follow it. */
export const Filter: Story = {
  args: {
    preset: {
      model: serviceModel,
      self: "Late or urgent",
      expression: "Queue.filter(.wait > target_wait || .urgent).count",
    },
  },
};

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

export const ReduceWithACondition: Story = {
  args: {
    preset: {
      model: serviceModel,
      self: "Urgent backlog",
      expression: "Queue.reduce(if(.urgent, acc + .wait, acc), 0)",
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

export const Percentiles: Story = {
  args: {
    preset: {
      model: serviceModel,
      self: "Wait spread",
      expression:
        "let slow = Queue.filter(.wait > 5) in\nlet typical = slow.median(.wait) in\nslow.percentile(.wait, 0.9) - typical",
    },
  },
};

/** An empty list: the last argument says what an aggregate gives then. */
export const NothingToComputeFrom: Story = {
  args: {
    preset: {
      model: serviceModel,
      self: "Slowest of the very late",
      expression: "Queue.filter(.wait > 100).max(.wait, -1)",
    },
  },
};

export const NestedFunctions: Story = {
  args: {
    preset: {
      model: serviceModel,
      self: "Pressure",
      expression:
        'if(Queue.count > 4 && "Idle desks".count < 3, round(max(Queue.average(.wait) - 10, 0) * sqrt(Queue.count)), min(Queue.count, 10))',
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

export const Empty: Story = {
  args: { preset: { model: serviceModel, self: "New metric", expression: "" } },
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
