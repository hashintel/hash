import { Button, Form, TextInput } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import { maxCategories } from "@local/hash-isomorphic-utils/flows/category";

import {
  getProblemRows,
  newCategoryRows,
  readCategoriesForm,
  toCategories,
} from "./categories-field/categories-form";
import { InputField } from "./input-field";
import { UnreadableCondition } from "./shared/condition-rows";
import { useRowKeys } from "./shared/use-row-keys";

import type { CategoryRow } from "./categories-field/categories-form";
import type { ComponentProps } from "react";

const label = "Categories";

const field = css({ display: "flex", flexDirection: "column", gap: "2" });
/* One box of rows, with a line between each, as in the designs. */
const rowList = css({
  borderWidth: "1px",
  borderStyle: "solid",
  borderColor: "bd.subtle",
  borderRadius: "lg",
});
const row = css({
  display: "flex",
  alignItems: "flex-start",
  gap: "1",
  padding: "1",
  "& + &": {
    borderTopWidth: "1px",
    borderTopStyle: "solid",
    borderTopColor: "bd.subtle",
  },
});
const rowInputs = css({ flex: "1", minWidth: "0" });
const addButton = css({ alignSelf: "flex-start" });

/**
 * Classify's categories, a row each with a name and an optional description. They are typed here rather than taken
 * from an earlier step; categories saved from elsewhere show as they are.
 */
export const CategoriesField = (props: ComponentProps<typeof InputField>) => {
  const { editor, stepId, input, source, problems } = props;
  const { getRowKey, forgetRowKey } = useRowKeys();

  if (source && source.kind !== "constant") {
    return <InputField {...props} />;
  }

  const errors = problems.map(({ code, message }) =>
    code === "missingInput" ? "Required" : message,
  );

  const rows = source
    ? source.payload.kind === "Category"
      ? readCategoriesForm(source.payload.value)
      : null
    : newCategoryRows;

  if (!rows) {
    return (
      <UnreadableCondition
        label={label}
        value={source?.payload.value}
        note="These categories weren't made here, so they can't be changed here. The step uses them as they are."
        resetLabel="Choose new categories"
        errors={errors}
        onReset={() => editor.setInputSource(stepId, input.name, null)}
      />
    );
  }

  const save = (next: CategoryRow[]) =>
    editor.setInputSource(stepId, input.name, {
      kind: "constant",
      payload: { kind: "Category", value: toCategories(next) },
    });

  const problemRows = getProblemRows(rows, errors);

  const atLimit = rows.length >= maxCategories;

  return (
    <Form.Field
      layout="block"
      as="legend"
      label={label}
      errors={errors.length > 0 ? errors : undefined}
      descriptionBottom='The step always picks one category. Add an "Other" category to catch the rest.'
    >
      <div className={field}>
        {rows.length > 0 && (
          <div className={rowList}>
            {rows.map((category, index) => {
              const number = index + 1;

              return (
                <div key={getRowKey(index)} className={row}>
                  <div className={rowInputs}>
                    <TextInput
                      variant="subtle"
                      value={category.name}
                      placeholder="Category name"
                      aria-label={`Category ${number} name`}
                      invalid={problemRows.has(index)}
                      onChange={(name) =>
                        save(rows.with(index, { ...category, name }))
                      }
                    />
                    <TextInput
                      variant="subtle"
                      size="sm"
                      value={category.description}
                      placeholder="Description (optional)"
                      aria-label={`Category ${number} description`}
                      onChange={(description) =>
                        save(rows.with(index, { ...category, description }))
                      }
                    />
                  </div>
                  <Button
                    variant="ghost"
                    size="sm"
                    iconName="close"
                    aria-label={`Remove category ${number}`}
                    tooltip="Remove"
                    onClick={() => {
                      forgetRowKey(index, rows.length);
                      save(rows.toSpliced(index, 1));
                    }}
                  />
                </div>
              );
            })}
          </div>
        )}
        <Button
          variant="ghost"
          size="sm"
          iconName="plus"
          className={addButton}
          disabled={atLimit}
          tooltip={
            atLimit
              ? `A step takes up to ${maxCategories} categories`
              : undefined
          }
          onClick={() => save([...rows, { name: "", description: "" }])}
        >
          Add category
        </Button>
      </div>
    </Form.Field>
  );
};
