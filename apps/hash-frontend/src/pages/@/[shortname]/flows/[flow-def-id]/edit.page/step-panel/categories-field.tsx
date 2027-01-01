import { Form, TagsInput } from "@hashintel/ds-components";
import { maxCategories } from "@local/hash-isomorphic-utils/flows/category";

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
 * So do more than the step takes, which only a definition saved elsewhere can have: a tag for each of a long list
 * would stall the panel.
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

  const tooMany = saved !== null && saved.length > maxCategories;
  const described = saved?.some(({ description }) => description !== undefined);

  if (!saved || tooMany || described) {
    return (
      <UnreadableCondition
        label={label}
        value={source?.payload.value}
        note={
          tooMany
            ? `There are more than ${maxCategories} categories, so they can't be changed here.`
            : `These categories ${described ? "have descriptions" : "weren't made here"}, so they can't be changed here. The step uses them as they are.`
        }
        resetLabel="Choose new categories"
        errors={errors}
        onReset={() => editor.setInputSource(stepId, input.name, null)}
      />
    );
  }

  const save = (names: string[]) => {
    const categories = toCategories(names);

    if (!categories) {
      return;
    }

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
      size="sm"
      layout="block"
      label={label}
      required={input.required}
      errors={errors.length > 0 ? errors : undefined}
      descriptionBottom={
        saved.length === maxCategories
          ? `The ${maxCategories}-category limit is reached. Remove a category to add another.`
          : 'The step always picks one category. Add an "Other" category to catch the rest.'
      }
    >
      <TagsInput
        size="sm"
        required={input.required}
        maxItems={maxCategories}
        value={saved.map(({ name }) => name)}
        placeholder="Add a category…"
        overflow="truncate"
        invalid={errors.length > 0}
        onChange={save}
      />
    </Form.Field>
  );
};
