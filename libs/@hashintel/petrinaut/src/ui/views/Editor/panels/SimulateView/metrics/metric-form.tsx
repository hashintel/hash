import { useStore } from "@tanstack/react-form";

import { Form, TextArea, TextInput } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import { getMetricDocumentUri } from "@hashintel/petrinaut-core";

import { CodeEditor } from "../../../../../monaco/code-editor";
import { Section, SectionList } from "../../../../../shared/section";

import type { MetricFormInstance } from "./use-metric-form";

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

export const MetricFormBody = ({
  form,
  metricSessionId,
  validateId,
}: {
  form: MetricFormInstance;
  metricSessionId: string;
  /** Why the draft cannot be the metric's id, or undefined when it can. */
  validateId: (draft: string) => string | undefined;
}) => {
  const { id, description, code } = useStore(
    form.store,
    (state) => state.values,
  );
  // An id not typed yet is no mistake to point at: the footer says it is missing.
  const idError = id === "" ? undefined : validateId(id);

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
              <code>state.places.&lt;Place&nbsp;ID&gt;</code> providing{" "}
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
