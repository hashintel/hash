import { typedActionDefinitions as actions } from "@local/hash-isomorphic-utils/flows/action-definitions";
import {
  constant,
  defineFlow,
  flowInput,
} from "@local/hash-isomorphic-utils/flows/define-flow";

import { defineScenario } from "../scenario.js";

const leadFlow = defineFlow(
  {
    flowDefinitionId: "00000000-0000-4000-8000-000000002479",
    name: "Transform text lead run",
    description: "Get the domain of a lead's email and look its company up",
    inputs: { email: flowInput("Text") },
  },
  ({ inputs, step }) => {
    const domain = step("domain", actions.transformText, {
      description: "Get the email's domain",
      inputs: {
        text: inputs.email,
        transform: constant("TextTransform", {
          operation: "extractEmailDomain",
        }),
      },
    });

    step("company", actions.enrichCompany, {
      description: "Look the company up",
      inputs: { company: domain.outputs.result.orSkip() },
    });

    return { outputs: { domain: domain.outputs.result } };
  },
);

const operationsFlow = defineFlow(
  {
    flowDefinitionId: "00000000-0000-4000-8000-000000002480",
    name: "Transform text operations run",
    description:
      "Each operation, chained from a flow input, an earlier step and fixed text, and a step after an empty result",
    inputs: { text: flowInput("Text") },
  },
  ({ inputs, step }) => {
    const trim = step("trim", actions.transformText, {
      description: "Trim the text",
      inputs: {
        text: inputs.text,
        transform: constant("TextTransform", { operation: "trim" }),
      },
    });

    const lower = step("lower", actions.transformText, {
      description: "Lowercase the trimmed text",
      inputs: {
        text: trim.outputs.result.orSkip(),
        transform: constant("TextTransform", { operation: "lowercase" }),
      },
    });

    step("upper", actions.transformText, {
      description: "Uppercase fixed text",
      inputs: {
        text: constant("Text", "hash.ai"),
        transform: constant("TextTransform", { operation: "uppercase" }),
      },
    });

    step("firstPart", actions.transformText, {
      description: "Keep what comes before the @",
      inputs: {
        text: lower.outputs.result.orSkip(),
        transform: constant("TextTransform", {
          operation: "split",
          separator: "@",
          part: "first",
        }),
      },
    });

    step("noSeparator", actions.transformText, {
      description: "Split at a separator the text doesn't have",
      inputs: {
        text: inputs.text,
        transform: constant("TextTransform", {
          operation: "split",
          separator: "#",
          part: "last",
        }),
      },
    });

    step("paddedDomain", actions.transformText, {
      description: "Get the domain of the untrimmed email",
      inputs: {
        text: inputs.text,
        transform: constant("TextTransform", {
          operation: "extractEmailDomain",
        }),
      },
    });

    const emptyPart = step("emptyPart", actions.transformText, {
      description: "Keep what comes after a trailing @",
      inputs: {
        text: constant("Text", "ka@"),
        transform: constant("TextTransform", {
          operation: "split",
          separator: "@",
          part: "last",
        }),
      },
    });

    step("afterEmpty", actions.transformText, {
      description: "Uppercase the empty part",
      inputs: {
        text: emptyPart.outputs.result.orSkip(),
        transform: constant("TextTransform", { operation: "uppercase" }),
      },
    });

    return { outputs: { lower: lower.outputs.result } };
  },
);

/**
 * The last run looks hash.ai up, which needs the user to have connected Clay and uses its credits. It comes last so
 * that, without a connection, the runs before it are still checked.
 */
export const scenario = defineScenario({
  name: "Transform text",
  purpose:
    "Skips Enrich company for a text that isn't one email address, runs every operation, including a split without its separator and an empty result that skips the step after it, and gets hash.ai from ka@hash.ai for Enrich company.",
  runs: [
    {
      flow: leadFlow,
      inputs: { email: { kind: "Text", value: "Ka <ka@hash.ai>" } },
      expect: {
        steps: {
          domain: { absentOutputs: ["result"] },
          company: { status: "SKIPPED" },
        },
      },
    },
    {
      flow: operationsFlow,
      inputs: { text: { kind: "Text", value: " Ka@HASH.ai " } },
      expect: {
        outputs: { lower: "ka@hash.ai" },
        steps: {
          trim: { outputs: { result: "Ka@HASH.ai" } },
          lower: { outputs: { result: "ka@hash.ai" } },
          upper: { outputs: { result: "HASH.AI" } },
          firstPart: { outputs: { result: "ka" } },
          noSeparator: { outputs: { result: " Ka@HASH.ai " } },
          paddedDomain: { outputs: { result: "hash.ai" } },
          emptyPart: { absentOutputs: ["result"] },
          afterEmpty: { status: "SKIPPED" },
        },
      },
    },
    {
      flow: leadFlow,
      inputs: { email: { kind: "Text", value: "ka@hash.ai" } },
      expect: {
        outputs: { domain: "hash.ai" },
        steps: {
          domain: { outputs: { result: "hash.ai" } },
          company: { outputs: { found: true, domain: "hash.ai" } },
        },
      },
    },
  ],
});
