import { typedActionDefinitions as actions } from "@local/hash-isomorphic-utils/flows/action-definitions";
import {
  constant,
  defineFlow,
  flowInput,
} from "@local/hash-isomorphic-utils/flows/define-flow";

import { defineScenario } from "../scenario.js";

const composedFlow = defineFlow(
  {
    flowDefinitionId: "00000000-0000-4000-8000-000000001832",
    name: "Send email run",
    description: "Send an email with a typed body to an address from an input",
    inputs: {
      to: flowInput("Text"),
      subject: flowInput("Text"),
    },
  },
  ({ inputs, step }) => {
    const send = step("send", actions.sendEmail, {
      description: "Send the email",
      inputs: {
        to: inputs.to,
        subject: inputs.subject,
        body: constant(
          "Text",
          "Hi Ada,\n\nYour order <#1832> has shipped & is on its way.\n\nThanks!",
        ),
      },
    });

    return { outputs: { messageId: send.outputs.messageId } };
  },
);

const draftedFlow = defineFlow(
  {
    flowDefinitionId: "00000000-0000-4000-8000-000000001833",
    name: "Draft and send email run",
    description: "Draft an email with AI and send its subject and body",
    inputs: {},
  },
  ({ step }) => {
    const draft = step("draft", actions.draftMessage, {
      description: "Draft the email",
      inputs: {
        instructions: constant(
          "Text",
          "Tell Ada, in two sentences, that her order has shipped. Sign off as the HASH team.",
        ),
      },
    });

    const send = step("send", actions.sendEmail, {
      description: "Send the draft",
      inputs: {
        to: constant("Text", "ada@hash.ai"),
        subject: draft.outputs.subject,
        body: draft.outputs.body,
        replyTo: constant("Text", "grace@hash.ai"),
      },
    });

    return { outputs: { messageId: send.outputs.messageId } };
  },
);

/**
 * The ID an email is given is different each time, so the runs expect statuses rather than outputs. With the worker's
 * `dummy` transporter, the emails are written to `var/ai-worker/dummy-email-transporter/email-dumps.yml`, with the
 * sender, Reply-to and ID of each.
 */
export const scenario = defineScenario({
  name: "Send email",
  purpose:
    "Sends an email composed from flow inputs and a typed body, sends one whose subject and body Draft message wrote, and refuses a recipient outside hash.ai, which only production may email.",
  runs: [
    {
      flow: composedFlow,
      inputs: {
        to: { kind: "Text", value: "ada@hash.ai" },
        subject: { kind: "Text", value: "Your order has shipped" },
      },
      expect: { steps: { send: {} } },
    },
    {
      flow: draftedFlow,
      inputs: {},
      expect: { steps: { draft: {}, send: {} } },
    },
    {
      flow: composedFlow,
      inputs: {
        to: { kind: "Text", value: "ada@example.com" },
        subject: { kind: "Text", value: "Your order has shipped" },
      },
      expect: { status: "FAILED", steps: { send: { status: "FAILED" } } },
    },
  ],
});
