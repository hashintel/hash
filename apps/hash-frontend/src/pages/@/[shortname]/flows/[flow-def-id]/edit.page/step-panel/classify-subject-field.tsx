import { useState } from "react";

import { Form, SegmentedControl } from "@hashintel/ds-components";

import { findStep } from "../shared/find-step";
import { getFieldProblems } from "./field-problems";
import { InputField } from "./input-field";
import { brokenSourceCodes } from "./input-sources";

import type { StepInputSource } from "@local/hash-isomorphic-utils/flows/types";
import type { ComponentProps } from "react";

type SubjectInputName = "text" | "entities";

const subjectInputNames: SubjectInputName[] = ["text", "entities"];

/** The side a step's saved sources are on: entities for a step saved with both, where the problem with it shows. */
const getSourceSide = (sources: Record<string, StepInputSource | undefined>) =>
  sources.entities ? "entities" : sources.text ? "text" : undefined;

/**
 * What Classify sorts, for its `text` input: a toggle between text and entities, then the field for the one picked.
 * Picking one clears the other, as the step takes only one. With neither given, the toggle stays on the side last
 * picked or saved until the step is left. Entity property selection is shown only for entities.
 */
export const ClassifySubjectField = (
  props: ComponentProps<typeof InputField>,
) => {
  const { editor, flowDefinition, stepId, actionDefinition, problems } = props;

  const step = findStep(flowDefinition.steps, stepId)?.step;
  const sources = step?.kind === "action" ? step.inputs : {};
  const sourceSide = getSourceSide(sources);

  /* Follows the side a source is set on, so clearing a saved entities source keeps showing entities. */
  const [picked, setPicked] = useState<SubjectInputName>(sourceSide ?? "text");

  if (sourceSide && sourceSide !== picked) {
    setPicked(sourceSide);
  }

  const shown = sourceSide ?? picked;
  const input = actionDefinition.inputs.find(({ name }) => name === shown);
  const propertiesInput = actionDefinition.inputs.find(
    ({ name }) => name === "entityProperties",
  );
  const { byInputName } = getFieldProblems(problems, [
    ...subjectInputNames,
    "entityProperties",
  ]);
  const sourceProblems = (byInputName.get(shown) ?? []).filter(({ code }) =>
    brokenSourceCodes.has(code),
  );
  const propertiesProblems = byInputName.get("entityProperties") ?? [];
  const fieldErrors = problems
    .filter(
      (problem) =>
        !sourceProblems.includes(problem) &&
        !(shown === "entities" && propertiesProblems.includes(problem)),
    )
    .map(({ message }) => message);

  if (!input) {
    return null;
  }

  return (
    <>
      <Form.Field
        size="sm"
        layout="inline"
        label="Classify"
        errors={fieldErrors.length > 0 ? fieldErrors : undefined}
      >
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
            if (next === "text" && sources.entityProperties) {
              editor.setInputSource(stepId, "entityProperties", null);
            }
          }}
        />
      </Form.Field>
      <InputField
        {...props}
        key={input.name}
        input={input}
        source={sources[input.name]}
        problems={sourceProblems}
      />
      {shown === "entities" && propertiesInput && (
        <InputField
          {...props}
          input={propertiesInput}
          source={sources.entityProperties}
          problems={propertiesProblems}
          description={propertiesInput.description}
        />
      )}
    </>
  );
};
