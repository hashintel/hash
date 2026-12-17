import { useStore } from "@tanstack/react-form";

import { Form, TextArea, TextInput } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import { getMetricDocumentUri } from "@hashintel/petrinaut-core";

import { ExpressionEditor } from "../../../../../expression-editor/expression-editor";
import { CodeEditor } from "../../../../../monaco/code-editor";
import { Section, SectionList } from "../../../../../shared/section";

import type { ExpressionAssistant } from "../../../../../expression-editor/assistant";
import type { MetricFormInstance } from "./use-metric-form";
import type {
  ExpressionModel,
  ExpressionTarget,
} from "@hashintel/petrinaut-core";

/** The metric of the form as an expression: its text, and what it is written against. */
type MetricFormExpression = {
  text: string;
  model: ExpressionModel;
  target: ExpressionTarget;
  /** Who writes the expression from a request in words, where the editor has one. */
  assistant?: ExpressionAssistant;
  onTextChange: (text: string) => void;
};

/** A name is what code reads, so it is set as code is. */
const nameInputStyle = css({
  "& input": {
    fontFamily: "mono",
  },
});

const codeFieldDescriptionStyle = css({
  '& [data-part="description"]': {
    textStyle: "xs",
    color: "neutral.s80",
    marginBottom: "3",
  },
});

/**
 * The fields of a metric. With an `expression` the metric is written as one;
 * without, its code is TypeScript written by hand, which the form shows and
 * does not edit.
 */
export const MetricFormBody = ({
  form,
  metricSessionId,
  nameError: nameErrorOf,
  expression,
}: {
  form: MetricFormInstance;
  metricSessionId: string;
  /** Why a text cannot be the metric's name, or `undefined` when it can. */
  nameError: (name: string) => string | undefined;
  expression: MetricFormExpression | null;
}) => {
  const { name, title, description, code } = useStore(
    form.store,
    (state) => state.values,
  );
  // An untouched field is not yet a mistake: the footer says what is missing.
  const nameError = name === "" ? undefined : nameErrorOf(name);
  const isFrozen = expression === null;

  return (
    <SectionList>
      <Section title="General" collapsible defaultOpen>
        <Form.Field
          label="Name"
          size="md"
          errors={nameError === undefined ? undefined : [nameError]}
        >
          <TextInput
            size="md"
            className={nameInputStyle}
            value={name}
            onChange={(value) => form.setFieldValue("name", value)}
            invalid={nameError !== undefined}
            disabled={isFrozen}
          />
        </Form.Field>

        <Form.Field label="Title" size="md">
          <TextInput
            size="md"
            value={title}
            onChange={(value) => form.setFieldValue("title", value)}
            disabled={isFrozen}
          />
        </Form.Field>

        <Form.Field label="Description" size="md">
          <TextArea
            className={css({ minHeight: "[80px]" })}
            size="md"
            value={description}
            onChange={(value) => form.setFieldValue("description", value)}
            disabled={isFrozen}
          />
        </Form.Field>
      </Section>

      {expression ? (
        <Section title="Expression" collapsible defaultOpen>
          <Form.Field
            as="legend"
            label="Expression"
            size="md"
            className={codeFieldDescriptionStyle}
            description="One number, from the places, parameters and other metrics of the net by name."
          >
            <ExpressionEditor
              label="Metric expression"
              value={expression.text}
              model={expression.model}
              target={expression.target}
              valueContext="the initial marking"
              assistant={expression.assistant}
              onChange={expression.onTextChange}
            />
          </Form.Field>
        </Section>
      ) : (
        <Section title="Code" collapsible defaultOpen>
          <Form.Field
            label="Code"
            hideLabel
            size="md"
            className={codeFieldDescriptionStyle}
            description="This metric is written in TypeScript. It runs like any other, and metrics and constraints can read it by its name, but it cannot be edited. To change it, delete it and write a metric as an expression."
          >
            <CodeEditor
              language="typescript"
              path={getMetricDocumentUri(metricSessionId)}
              value={code}
              height="300px"
              options={{ readOnly: true }}
            />
          </Form.Field>
        </Section>
      )}
    </SectionList>
  );
};
