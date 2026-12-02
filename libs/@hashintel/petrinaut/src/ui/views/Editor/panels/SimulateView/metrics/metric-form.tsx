import { useStore } from "@tanstack/react-form";

import { Form, TextArea, TextInput } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import { getMetricDocumentUri } from "@hashintel/petrinaut-core";

import {
  ExpressionField,
  ExpressionFieldSwitches,
} from "../../../../../expression-editor/expression-field";
import { CodeEditor } from "../../../../../monaco/code-editor";
import { Section, SectionList } from "../../../../../shared/section";

import type { ExpressionAssistant } from "../../../../../expression-editor/expression-editor/assistant";
import type { MetricFormInstance } from "./use-metric-form";
import type {
  ExpressionDialect,
  ExpressionModel,
  ExpressionTarget,
} from "@hashintel/petrinaut-core";

/** The metric of the form as an expression: its text, and what it is written against. */
export type MetricFormExpression = {
  text: string;
  dialect: ExpressionDialect;
  model: ExpressionModel;
  target: ExpressionTarget;
  assistant: ExpressionAssistant;
  onTextChange: (text: string) => void;
  onDialectChange: (dialect: ExpressionDialect) => void;
};

const codeFieldDescriptionStyle = css({
  '& [data-part="description"]': {
    fontSize: "xs",
    color: "neutral.s80",
    lineHeight: "[1.4]",
    marginBottom: "3",
  },
});

const idInputStyle = css({
  "& input": {
    fontFamily: "mono",
  },
});

/**
 * The fields of a metric. With an `expression` the metric is written as one;
 * without, its code is TypeScript written by hand, from a model saved
 * before, which the form shows and does not edit.
 */
export const MetricFormBody = ({
  form,
  metricSessionId,
  validateId,
  expression,
}: {
  form: MetricFormInstance;
  metricSessionId: string;
  /** Why the draft cannot be the metric's id, or undefined when it can. */
  validateId: (draft: string) => string | undefined;
  expression: MetricFormExpression | null;
}) => {
  const { id, description, code } = useStore(
    form.store,
    (state) => state.values,
  );
  // An id not typed yet is no mistake to point at: the footer says it is missing.
  const idError = id === "" ? undefined : validateId(id);
  const isFrozen = expression === null;

  return (
    <SectionList>
      <Section title="General" collapsible defaultOpen>
        <Form.Field
          label="ID"
          size="sm"
          errors={idError ? [idError] : undefined}
        >
          <TextInput
            size="sm"
            className={idInputStyle}
            value={id}
            onChange={(value) => form.setFieldValue("id", value)}
            invalid={idError !== undefined}
            disabled={isFrozen}
          />
        </Form.Field>

        <Form.Field label="Description" size="sm">
          <TextArea
            className={css({ minHeight: "[80px]" })}
            size="sm"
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
            size="sm"
            className={codeFieldDescriptionStyle}
            description="One number, from the places, parameters and other metrics of the net by their IDs."
            labelActions={
              <ExpressionFieldSwitches
                dialect={expression.dialect}
                onDialectChange={expression.onDialectChange}
              />
            }
          >
            <ExpressionField
              label="Metric expression"
              value={expression.text}
              model={expression.model}
              target={expression.target}
              dialect={expression.dialect}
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
            size="sm"
            className={codeFieldDescriptionStyle}
            description="This metric is written in TypeScript. It runs as before, and other metrics and constraints can read it by its ID, but it cannot be edited. To change it, delete it and write a metric as an expression."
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
