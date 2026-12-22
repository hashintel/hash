import { Form } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import { getDocumentUri } from "@hashintel/petrinaut-core";

import { useIsReadOnly } from "../../../../../../../react/editing/use-is-read-only";
import { usePetrinautMutations } from "../../../../../../../react/editing/use-petrinaut-mutations";
import { CodeEditor } from "../../../../../../monaco/code-editor";
import { useCodeAssistant } from "../../code-assistant";
import { useDiffEqPropertiesContext } from "../context";
import { defaultEquationCode } from "../default-equation-code";

// Sits under the section of fields, at the distance that separates two fields.
const codeFieldStyle = css({
  display: "flex",
  flexDirection: "column",
  flex: "1",
  minHeight: "0",
  marginTop: "5",
});

const codeEditorBoxStyle = css({
  display: "flex",
  flexDirection: "column",
  flex: "1",
  minHeight: "0",
});

export const DifferentialEquationCodeField: React.FC = () => {
  const { differentialEquation, types } = useDiffEqPropertiesContext();
  const { updateDifferentialEquation } = usePetrinautMutations();
  const isReadOnly = useIsReadOnly();
  const assistant = useCodeAssistant({
    kind: "dynamics",
    label: `Differential equation "${differentialEquation.name}"`,
    template: () => defaultEquationCode(differentialEquation, types),
  });

  return (
    <Form.Field as="legend" label="Code" size="md" className={codeFieldStyle}>
      <div className={codeEditorBoxStyle}>
        <CodeEditor
          path={getDocumentUri(
            "differential-equation",
            differentialEquation.id,
          )}
          language="typescript"
          assistant={assistant}
          value={differentialEquation.code}
          height="100%"
          onChange={(newCode) => {
            updateDifferentialEquation({
              equationId: differentialEquation.id,
              update: { code: newCode ?? "" },
            });
          }}
          options={{ readOnly: isReadOnly }}
        />
      </div>
    </Form.Field>
  );
};
