import { Form, Select, TextInput } from "@hashintel/ds-components";
import { payloadKindSchemas } from "@local/hash-isomorphic-utils/flows/payload-schemas";

import { getPathInSource } from "./field-problems";
import { InputField } from "./input-field";
import { UnreadableCondition } from "./shared/condition-rows";

import type { TextTransform } from "@local/hash-isomorphic-utils/flows/text-transform";
import type { ComponentProps } from "react";

type Operation = TextTransform["operation"];
type Part = Extract<TextTransform, { operation: "split" }>["part"];

/** In the order Operation lists them. */
const operations: { value: Operation; text: string }[] = [
  { value: "extractEmailDomain", text: "Extract email domain" },
  { value: "trim", text: "Trim whitespace" },
  { value: "lowercase", text: "Lowercase" },
  { value: "uppercase", text: "Uppercase" },
  { value: "split", text: "Split" },
];

const parts: { value: Part; text: string }[] = [
  { value: "first", text: "First part" },
  { value: "last", text: "Last part" },
];

/** Transform text's transform: an operation and, for a split, its separator and the part to keep. */
export const TextTransformField = (
  props: ComponentProps<typeof InputField>,
) => {
  const { editor, stepId, input, source, problems } = props;

  if (source && source.kind !== "constant") {
    return <InputField {...props} />;
  }

  const save = (transform: TextTransform | null) =>
    editor.setInputSource(
      stepId,
      input.name,
      transform && {
        kind: "constant",
        payload: { kind: "TextTransform", value: transform },
      },
    );

  /* A problem with the separator is shown under it, any other under Operation. */
  const toError = ({ code, message }: (typeof problems)[number]) =>
    code === "missingInput" ? "Required" : message;
  const separatorErrors = problems
    .filter((problem) => getPathInSource(problem).at(-1) === "separator")
    .map(toError);
  const operationErrors = problems
    .filter((problem) => getPathInSource(problem).at(-1) !== "separator")
    .map(toError);

  const parsed =
    source?.payload.kind === "TextTransform"
      ? payloadKindSchemas.TextTransform.safeParse(source.payload.value)
      : undefined;

  if (source && !parsed?.success) {
    return (
      <UnreadableCondition
        label="Operation"
        value={source.payload.value}
        note="This transform can't be shown here, so it can't be changed. The step runs it as it is."
        resetLabel="Choose a new operation"
        errors={operationErrors}
        onReset={() => save(null)}
      />
    );
  }

  const transform = parsed?.data;

  return (
    <>
      <Form.Field
        layout="inline"
        label="Operation"
        errors={operationErrors.length > 0 ? operationErrors : undefined}
      >
        <Select<Operation>
          items={operations}
          value={transform?.operation ?? null}
          placeholder="Choose…"
          onChange={(operation) =>
            save(
              operation === null
                ? null
                : operation === "split"
                  ? { operation, separator: "", part: "last" }
                  : { operation },
            )
          }
        />
      </Form.Field>
      {transform?.operation === "split" && (
        <>
          <Form.Field
            layout="inline"
            label="Separator"
            errors={separatorErrors.length > 0 ? separatorErrors : undefined}
          >
            <TextInput
              value={transform.separator}
              placeholder="e.g. @"
              invalid={separatorErrors.length > 0}
              onChange={(separator) => save({ ...transform, separator })}
            />
          </Form.Field>
          <Form.Field layout="inline" label="Keep">
            <Select<Part>
              items={parts}
              required
              value={transform.part}
              onChange={(part) => save({ ...transform, part })}
            />
          </Form.Field>
        </>
      )}
    </>
  );
};
