import { ExpressionPlayground } from "./story-playground";
import { serviceModel } from "./story-presets";

import type { ExpressionAssistant } from "./assistant";
import type { AssistReply } from "@hashintel/petrinaut-core";
import type { Meta, StoryObj } from "@storybook/react-vite";

/**
 * Writing an expression from a request in words. The button at the end of
 * the field turns the field into the request. What the assistant writes is
 * run through the check of the editor, and it is told what the check says
 * until an expression passes: only then does the field take it.
 */
const meta = {
  title: "Components/Expression editor/Assistant",
  component: ExpressionPlayground,
  parameters: { layout: "fullscreen" },
  args: { kind: "metric", readOnly: false },
  argTypes: {
    kind: { control: false },
    preset: { control: false },
    assistant: { control: false },
  },
} satisfies Meta<typeof ExpressionPlayground>;

export default meta;

type Story = StoryObj<typeof meta>;

/** An assistant that answers from a list, one answer per call, after a pause. */
const scripted = (replies: AssistReply[], pause = 900): ExpressionAssistant => {
  let calls = 0;
  return ({ signal }) =>
    new Promise((resolve, reject) => {
      const reply = replies[calls % replies.length]!;
      calls += 1;
      const timer = setTimeout(() => resolve(reply), pause);
      signal?.addEventListener("abort", () => {
        clearTimeout(timer);
        reject(new DOMException("Stopped", "AbortError"));
      });
    });
};

/**
 * The answers are written here. The first reads an attribute from the
 * place, the second misspells it, the third checks.
 */
export const ChecksBeforeItApplies: Story = {
  args: {
    preset: { model: serviceModel, self: "Longest wait", expression: "" },
    assistant: scripted([
      { expression: "MAX(Queue.wait)", note: "The longest wait." },
      { expression: "MAX(Queue, .wiat)", note: "The longest wait." },
      { expression: "MAX(Queue, .wait)", note: "The longest wait." },
    ]),
  },
};

/** Every answer fails the check: the field keeps what it had. */
export const NeverChecks: Story = {
  args: {
    preset: {
      model: serviceModel,
      self: "Longest wait",
      expression: "MAX(Queue, .wait)",
    },
    assistant: scripted([{ expression: "Queue + 1", note: "" }], 500),
  },
};

/** The assistant says the request cannot be written. */
export const CannotBeWritten: Story = {
  args: {
    preset: { model: serviceModel, self: "Longest wait", expression: "" },
    assistant: scripted([
      {
        expression: null,
        note: "The tokens of Queue carry no arrival time, so the time since the last arrival cannot be computed.",
      },
    ]),
  },
};

/** An expression with an error: Enter with no words asks for a fix. */
export const FixesWhatIsThere: Story = {
  args: {
    preset: {
      model: serviceModel,
      self: "Longest wait",
      expression: "MAX(Queue.wait) + Queue",
    },
    assistant: scripted([
      { expression: "MAX(Queue, .wait) + Queue.count", note: "" },
    ]),
  },
};
