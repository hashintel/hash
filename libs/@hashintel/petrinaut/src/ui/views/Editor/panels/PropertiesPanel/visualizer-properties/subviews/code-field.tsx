import { Form } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";
import { getDocumentUri } from "@hashintel/petrinaut-core";

import { useIsReadOnly } from "../../../../../../../react/editing/use-is-read-only";
import { usePetrinautMutations } from "../../../../../../../react/editing/use-petrinaut-mutations";
import { CodeEditor } from "../../../../../../monaco/code-editor";
import { useVisualizerPropertiesContext } from "../context";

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

/** The code of the visualizer, which takes the net's state and returns a picture of it. */
export const VisualizerCodeField: React.FC = () => {
  const { visualizer } = useVisualizerPropertiesContext();
  const { updateNetVisualizer } = usePetrinautMutations();
  const isReadOnly = useIsReadOnly();

  return (
    <Form.Field as="legend" label="Code" size="md" className={codeFieldStyle}>
      <div className={codeEditorBoxStyle}>
        <CodeEditor
          path={getDocumentUri("net-visualizer", visualizer.id)}
          language="typescript"
          value={visualizer.code}
          height="100%"
          onChange={(code) =>
            updateNetVisualizer({
              visualizerId: visualizer.id,
              update: { code: code ?? "" },
            })
          }
          options={{ readOnly: isReadOnly }}
        />
      </div>
    </Form.Field>
  );
};
