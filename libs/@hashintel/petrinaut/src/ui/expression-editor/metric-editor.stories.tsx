import { ExpressionPlayground } from "./expression-editor/playground";
import { epidemicModel, serviceModel } from "./expression-editor/presets";

import type { Meta, StoryObj } from "@storybook/react-vite";

/**
 * The editor of a metric, written as a formula: a function before its
 * arguments, and an attribute of the token at hand after a dot. The lists
 * on the left are the model it reads.
 */
const meta = {
  title: "Components/Expression editor/Metric",
  component: ExpressionPlayground,
  parameters: { layout: "fullscreen" },
  args: { kind: "metric", dialect: "formula", readOnly: false },
  argTypes: {
    kind: { control: false },
    dialect: { control: false },
    preset: { control: false },
  },
} satisfies Meta<typeof ExpressionPlayground>;

export default meta;

type Story = StoryObj<typeof meta>;

/** A place where a number is needed is how many tokens it holds. */
export const Counting: Story = {
  args: {
    preset: {
      model: epidemicModel,
      self: "Attack rate",
      expression:
        "(Infected + Recovered) / (Susceptible + Infected + Recovered)",
    },
  },
};

/** `.count` after a place says the same, and is drawn as half of its pill. */
export const CountWrittenOut: Story = {
  args: {
    preset: {
      model: epidemicModel,
      self: "Active",
      expression: "Infected + Recovered.count",
    },
  },
};

/** With no token read after the list, a function takes each place for its count. */
export const LargerOfTwoCounts: Story = {
  args: {
    preset: {
      model: serviceModel,
      self: "Busiest",
      expression: 'MAX(Queue, "Served today") - MAX(Queue, .wait)',
    },
  },
};

export const FilterThenAggregate: Story = {
  args: {
    preset: {
      model: serviceModel,
      self: "Weighted backlog",
      expression: "SUM(FILTER(Queue, NOT .urgent), .wait * .priority)",
    },
  },
};

/**
 * REDUCE builds a number token by token: `acc` is the result so far, which
 * starts as the last argument.
 */
export const Reduce: Story = {
  args: {
    preset: {
      model: serviceModel,
      self: "Longest wait",
      expression: "REDUCE(Queue, MAX(acc, .wait), 0)",
    },
  },
};

/** MEDIAN and PERCENTILE, on a list named once and used twice. */
export const Percentiles: Story = {
  args: {
    preset: {
      model: serviceModel,
      self: "Wait spread",
      expression:
        "let slow = FILTER(Queue, .wait > 5) in\nlet typical = MEDIAN(slow, .wait) in\nPERCENTILE(slow, .wait, 0.9) - typical",
    },
  },
};

/**
 * `let name = value in` gives a value a name for the rest of the expression.
 * Each one takes a line, with its value at the end of it.
 */
export const NamedValues: Story = {
  args: {
    preset: {
      model: epidemicModel,
      self: "Attack rate percent",
      expression:
        "let total = Susceptible.count + Infected.count + Recovered.count in\nlet affected = Infected.count + Recovered.count in\nROUND(RATIO(affected, total) * 100)",
    },
  },
};

/** A call is a node of the colour of its kind, and a call inside another sits in a lower frame. */
export const NestedFunctions: Story = {
  args: {
    preset: {
      model: serviceModel,
      self: "Pressure",
      expression:
        'IF(Queue.count > 4 AND "Idle desks".count < 3, ROUND(MAX(AVERAGE(Queue, .wait) - 10, 0) * SQRT(Queue.count)), MIN(Queue.count, 10))',
    },
  },
};

/** A name of several words is written between quotes, and drawn as one chip. */
export const NamesWithSpaces: Story = {
  args: {
    preset: {
      model: serviceModel,
      self: "Desk load",
      expression: 'RATIO("Busy desks".count, Desks)',
    },
  },
};

/** "Population" is being written to read a metric that reads it back. */
export const ReadsItself: Story = {
  args: {
    preset: {
      model: epidemicModel,
      self: "Population",
      expression: '"Infected share" * 2',
    },
  },
};

export const Empty: Story = {
  args: { preset: { model: serviceModel, self: "New metric", expression: "" } },
};

export const ReadOnly: Story = {
  args: {
    readOnly: true,
    preset: {
      model: serviceModel,
      self: "Average wait",
      expression: "AVERAGE(Queue, .wait)",
    },
  },
};
