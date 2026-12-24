import { Form, TagsInput } from "@hashintel/ds-components";

import { getNameLabel } from "../shared/name-label";
import { InputField } from "./input-field";
import { UnreadableCondition } from "./shared/condition-rows";

import type { ComponentProps } from "react";

const isTextList = (value: unknown): value is string[] =>
  Array.isArray(value) &&
  (value as unknown[]).every((item) => typeof item === "string");

/**
 * A list of names typed on the step, such as Get person's attributes: each once, without surrounding spaces, as the
 * step reads them.
 */
export const NamesField = (props: ComponentProps<typeof InputField>) => {
  const { editor, stepId, input, source, problems } = props;

  if (source && source.kind !== "constant") {
    return <InputField {...props} />;
  }

  const label = getNameLabel(input.name);
  const errors = problems.map(({ code, message }) =>
    code === "missingInput" ? "Required" : message,
  );

  const saved = source
    ? source.payload.kind === "Text" && isTextList(source.payload.value)
      ? source.payload.value
      : null
    : [];

  if (!saved) {
    return (
      <UnreadableCondition
        label={label}
        value={source?.payload.value}
        note="These names can't be shown here, so they can't be changed. The step uses them as they are."
        resetLabel="Choose new names"
        errors={errors}
        onReset={() => editor.setInputSource(stepId, input.name, null)}
      />
    );
  }

  const save = (names: string[]) => {
    const kept = [...new Set(names.map((name) => name.trim()))].filter(
      (name) => name !== "",
    );

    editor.setInputSource(
      stepId,
      input.name,
      kept.length === 0
        ? null
        : { kind: "constant", payload: { kind: "Text", value: kept } },
    );
  };

  return (
    <Form.Field
      size="sm"
      layout="block"
      label={label}
      required={input.required}
      errors={errors.length > 0 ? errors : undefined}
      descriptionBottom={input.description}
    >
      <TagsInput
        size="sm"
        required={input.required}
        value={saved}
        placeholder="Add a name…"
        overflow="truncate"
        invalid={errors.length > 0}
        onChange={save}
      />
    </Form.Field>
  );
};
