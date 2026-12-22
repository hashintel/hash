import { Form } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import { getMetricDocumentUri } from "@hashintel/petrinaut-core";

import { CodeEditor } from "../../../../../../monaco/code-editor";
import { useMetricLspSession } from "../../../SimulateView/metrics/use-metric-lsp-session";
import { useMetricPropertiesContext } from "../context";

const codeFieldStyle = css({
  display: "flex",
  flexDirection: "column",
  minHeight: "0",
});

const codeEditorBoxStyle = css({
  display: "flex",
  flexDirection: "column",
  flex: "1",
  minHeight: "0",
});

/**
 * The code of a metric written in TypeScript, shown and not edited. It is
 * checked in a language session named after the metric, so what does not
 * compile in it is still marked.
 */
export const MetricCodeField: React.FC<{
  /** Said under the label: why the code cannot be edited. */
  description?: React.ReactNode;
}> = ({ description }) => {
  const { metric } = useMetricPropertiesContext();
  const code = metric.code ?? "";
  const sessionId = useMetricLspSession(code, metric.id);

  return (
    <Form.Field
      as="legend"
      label="Code"
      size="sm"
      className={codeFieldStyle}
      description={description}
    >
      <div className={codeEditorBoxStyle}>
        <CodeEditor
          path={getMetricDocumentUri(sessionId)}
          language="typescript"
          value={code}
          height="100%"
          options={{ readOnly: true }}
        />
      </div>
    </Form.Field>
  );
};
