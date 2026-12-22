import { writeUntilChecked } from "../plugins/text-edit";
import { ExpressionPlayground } from "./story-playground";
import { serviceModel } from "./story-presets";

import type { TextEditReply } from "../plugins/text-edit";
import type { ExpressionAssistant } from "./assistant";
import type { Meta, StoryObj } from "@storybook/react-vite";

/**
 * Writing an expression from a request in words. The button at the end of
 * the field turns the field into the request. The assistant is given the
 * check of the field: the one here asks it of each expression it writes and
 * writes again until one passes. The field takes what it answers and marks
 * it as it marks what is typed.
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

/** What the scripted assistant writes: an expression, or null with why it writes none. */
type Scripted = { expression: string | null; note: string };

const replyOf = ({ expression, note }: Scripted): TextEditReply =>
  expression === null
    ? { kind: "declined", note }
    : { kind: "edit", text: expression, note };

/**
 * An assistant that writes from a list, one text per attempt, after a
 * pause, and has the check of the request judge each one.
 */
const scripted = (replies: Scripted[], pause = 900): ExpressionAssistant => ({
  label: "A metric of the story",
  edit: (request) =>
    writeUntilChecked({
      request,
      write: ({ previous }) =>
        new Promise((resolve, reject) => {
          const reply = replies[previous.length % replies.length]!;
          const timer = setTimeout(() => resolve(replyOf(reply)), pause);
          request.signal.addEventListener("abort", () => {
            clearTimeout(timer);
            reject(new DOMException("Stopped", "AbortError"));
          });
        }),
    }),
});

/**
 * The answers are written here. The first reads an attribute from the
 * place, the second misspells it, the third checks.
 */
export const WritesUntilItChecks: Story = {
  args: {
    preset: { model: serviceModel, self: "Longest wait", expression: "" },
    assistant: scripted([
      { expression: "MAX(Queue.wait)", note: "The longest wait." },
      { expression: "MAX(Queue, .wiat)", note: "The longest wait." },
      { expression: "MAX(Queue, .wait)", note: "The longest wait." },
    ]),
  },
};

/** Every answer fails the check: the field takes the last one, and marks it. */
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
