import { useState, useSyncExternalStore } from "react";

import { Form, SegmentedControl } from "@hashintel/ds-components";
import { classifySubjectMessage } from "@local/hash-isomorphic-utils/flows/category";

import { findStep } from "../shared/find-step";
import { getFieldProblems } from "./field-problems";
import { InputField } from "./input-field";

import type { ComponentProps } from "react";

type SubjectInputName = "text" | "entities";

const subjectInputNames: SubjectInputName[] = ["text", "entities"];

/**
 * What Classify sorts, for its `text` input: a toggle between text and entities, then the field for the one picked.
 * Picking one clears the other, as the step takes only one; with neither given, the toggle remembers the pick until
 * the step is left.
 */
export const ClassifySubjectField = (
  props: ComponentProps<typeof InputField>,
) => {
  const { editor, flowDefinition, stepId, actionDefinition } = props;
  const [picked, setPicked] = useState<SubjectInputName>("text");
  const { problemsByStepId } = useSyncExternalStore(
    editor.subscribe,
    editor.getState,
  );

  const step = findStep(flowDefinition.steps, stepId)?.step;
  const sources = step?.kind === "action" ? step.inputs : {};

  /* A step saved with both shows entities, where the problem with it is reported. */
  const shown: SubjectInputName = sources.entities
    ? "entities"
    : sources.text
      ? "text"
      : picked;
  const input = actionDefinition.inputs.find(({ name }) => name === shown);

  if (!input) {
    return null;
  }

  /* Problems with either show under the one shown. Neither given reads as a missing value. */
  const { byInputName } = getFieldProblems(
    problemsByStepId.get(stepId) ?? [],
    subjectInputNames,
  );
  const problems = subjectInputNames
    .flatMap((name) => byInputName.get(name) ?? [])
    .map((problem) =>
      !sources.text &&
      !sources.entities &&
      problem.message === classifySubjectMessage
        ? { ...problem, code: "missingInput" as const }
        : problem,
    );

  return (
    <>
      <Form.Field layout="inline" label="Classify">
        <SegmentedControl<SubjectInputName>
          size="sm"
          aria-label="What to classify"
          items={[
            { value: "text", label: "Text" },
            { value: "entities", label: "Entities" },
          ]}
          value={shown}
          onChange={(next) => {
            setPicked(next);

            for (const name of subjectInputNames) {
              if (name !== next && sources[name]) {
                editor.setInputSource(stepId, name, null);
              }
            }
          }}
        />
      </Form.Field>
      <InputField
        {...props}
        key={input.name}
        input={input}
        source={sources[input.name]}
        problems={problems}
      />
    </>
  );
};
