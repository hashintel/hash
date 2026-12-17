import { useStore } from "@tanstack/react-form";

import { Form, TextArea, TextInput } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import { getMetricDocumentUri } from "@hashintel/petrinaut-core";

import { CodeEditor } from "../../../../../monaco/code-editor";
import { Section, SectionList } from "../../../../../shared/section";

import type { MetricFormInstance } from "./use-metric-form";

/** A name is what code reads, so it is set as code is. */
const nameInputStyle = css({
  "& input": {
    fontFamily: "mono",
  },
});

const codeFieldDescriptionStyle = css({
  '& [data-part="description"]': {
    fontSize: "xs",
    color: "neutral.s80",
    lineHeight: "[1.4]",
    marginBottom: "3",
  },
});

export const MetricFormBody = ({
  form,
  metricSessionId,
  nameError: nameErrorOf,
}: {
  form: MetricFormInstance;
  metricSessionId: string;
  /** Why a text cannot be the metric's name, or `undefined` when it can. */
  nameError: (name: string) => string | undefined;
}) => {
  const { name, title, description, code } = useStore(
    form.store,
    (state) => state.values,
  );
  // An untouched field is not yet a mistake: the footer says what is missing.
  const nameError = name === "" ? undefined : nameErrorOf(name);

  return (
    <SectionList>
      <Section title="General" collapsible defaultOpen>
        <Form.Field
          label="Name"
          size="sm"
          errors={nameError === undefined ? undefined : [nameError]}
        >
          <TextInput
            size="sm"
            className={nameInputStyle}
            value={name}
            onChange={(value) => form.setFieldValue("name", value)}
            invalid={nameError !== undefined}
          />
        </Form.Field>

        <Form.Field label="Title" size="sm">
          <TextInput
            size="sm"
            value={title}
            onChange={(value) => form.setFieldValue("title", value)}
          />
        </Form.Field>

        <Form.Field label="Description" size="sm">
          <TextArea
            className={css({ minHeight: "[80px]" })}
            size="sm"
            value={description}
            onChange={(value) => form.setFieldValue("description", value)}
          />
        </Form.Field>
      </Section>

      <Section title="Code" collapsible defaultOpen>
        <Form.Field
          label="Code"
          hideLabel
          size="sm"
          className={codeFieldDescriptionStyle}
          description={
            <>
              Function body invoked with{" "}
              <code>state.places.&lt;PlaceName&gt;</code> providing{" "}
              <code>count</code> and (for colored places) <code>tokens</code>.
              Must <code>return</code> a finite number.
            </>
          }
        >
          <CodeEditor
            language="typescript"
            path={getMetricDocumentUri(metricSessionId)}
            value={code}
            onChange={(value) => form.setFieldValue("code", value ?? "")}
            height="300px"
          />
        </Form.Field>
      </Section>
    </SectionList>
  );
};
