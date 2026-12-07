import { Form, TagsInput } from "@hashintel/ds-components";

import {
  readCategories,
  toCategories,
} from "./categories-field/categories-form";
import { InputField } from "./input-field";
import { UnreadableCondition } from "./shared/condition-rows";

import type { ComponentProps } from "react";

const label = "Categories";

/**
 * Classify's categories, by name. They are typed here rather than taken from an earlier step. Categories this field
 * can't show in full, such as ones saved elsewhere with descriptions, which the model reads, show as they were saved.
 */
export const CategoriesField = (props: ComponentProps<typeof InputField>) => {
  const { editor, stepId, input, source, problems } = props;

  if (source && source.kind !== "constant") {
    return <InputField {...props} />;
  }

  const errors = problems.map(({ code, message }) =>
    code === "missingInput" ? "Required" : message,
  );

  const saved = source
    ? source.payload.kind === "Category"
      ? readCategories(source.payload.value)
      : null
    : [];

  const described = saved?.some(({ description }) => description !== undefined);

  if (!saved || described) {
    return (
      <UnreadableCondition
        label={label}
        value={source?.payload.value}
        note={`These categories ${described ? "have descriptions" : "weren't made here"}, so they can't be changed here. The step uses them as they are.`}
        resetLabel="Choose new categories"
        errors={errors}
        onReset={() => editor.setInputSource(stepId, input.name, null)}
      />
    );
  }

  const save = (names: string[]) => {
    const categories = toCategories(names);

    editor.setInputSource(
      stepId,
      input.name,
      categories.length === 0
        ? null
        : {
            kind: "constant",
            payload: { kind: "Category", value: categories },
          },
    );
  };

  return (
    <Form.Field
      layout="block"
      label={label}
      errors={errors.length > 0 ? errors : undefined}
      descriptionBottom='The step always picks one category. Add an "Other" category to catch the rest.'
    >
      <TagsInput
        value={saved.map(({ name }) => name)}
        placeholder="Add a category…"
        overflow="truncate"
        invalid={errors.length > 0}
        onChange={save}
      />
    </Form.Field>
  );
};
