import {
  epidemicModel,
  serviceModel,
  simulateEpidemic,
} from "./expression-editor/presets";
import { PrototypeBench } from "./expression-editor/prototype-bench";

import type { Meta, StoryObj } from "@storybook/react-vite";

/**
 * Three prototypes of the field, each on its own and side by side. The box
 * around a field drags narrower by its corner, and `font` sets the one font
 * of the field.
 */
const meta = {
  title: "Components/Expression editor/Prototypes",
  component: PrototypeBench,
  parameters: { layout: "fullscreen" },
  args: { kind: "constraint", dialect: "formula", font: "body", width: 420 },
  argTypes: {
    kind: { control: false },
    dialect: { control: false },
    preset: { control: false },
    prototypes: { control: false },
    font: { control: "inline-radio", options: ["body", "mono"] },
    width: { control: { type: "range", min: 240, max: 900, step: 10 } },
  },
} satisfies Meta<typeof PrototypeBench>;

export default meta;

type Story = StoryObj<typeof meta>;

const response = {
  model: epidemicModel,
  simulate: simulateEpidemic,
  expression:
    "ALWAYS(Infected.count > 300 => EVENTUALLY(Infected.count < 150, 0, 30))",
};

const backlog = {
  model: serviceModel,
  expression: "SUM(FILTER(Queue, NOT .urgent), .wait * .priority)",
};

export const BreaksBetweenArguments: Story = {
  name: "A. Breaks between arguments",
  args: { prototypes: ["inline"], preset: response },
};

export const LaidOutByTheFormatter: Story = {
  name: "B. Laid out by the formatter",
  args: { prototypes: ["block"], preset: response },
};

export const SlotsOnTheTree: Story = {
  name: "C. Slots on the tree",
  args: { prototypes: ["slots"], preset: response },
};

/** The same text in each prototype and in the field of the editor, at one width. */
export const SideBySide: Story = {
  args: {
    prototypes: ["today", "inline", "block", "slots"],
    preset: response,
  },
};

export const SideBySideMetric: Story = {
  args: {
    prototypes: ["today", "inline", "block", "slots"],
    kind: "metric",
    preset: backlog,
  },
};

export const SideBySideFluent: Story = {
  args: {
    prototypes: ["today", "inline", "block", "slots"],
    kind: "metric",
    dialect: "fluent",
    preset: {
      model: serviceModel,
      expression: "Queue.filter(!.urgent).sum(.wait * .priority)",
    },
  },
};

/** Empty, to write an expression from nothing. */
export const SideBySideEmpty: Story = {
  args: {
    prototypes: ["inline", "block", "slots"],
    preset: { ...response, expression: "" },
  },
};
