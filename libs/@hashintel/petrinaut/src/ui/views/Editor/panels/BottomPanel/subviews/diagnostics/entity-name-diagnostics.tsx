import { use, useState } from "react";

import { cx } from "@hashintel/ds-helpers/css";

import { ActiveNetContext } from "../../../../../../../react/document/active-net-context";
import { useEditorActions } from "../../../../../../../react/state/editor-context";
import { problemTextStyle } from "../../../../../../shared/problem-severity";
import { DiagnosticsGroup } from "./diagnostics-group";
import { revealOfEntityNameProblem } from "./entity-name-reveal";
import { describeSeverityCounts } from "./severity-counts";
import {
  bulletStyle,
  diagnosticButtonStyle,
  diagnosticItemStyle,
  diagnosticsListStyle,
  diagnosticTextStyle,
} from "./styles";

import type { EntityNameProblem } from "@hashintel/petrinaut-core";

/**
 * The entities whose name cannot stand: a name that is not one of its kind,
 * or one another entity of its namespace has. Each one is an error. Clicking
 * a problem opens the net of its entity and selects it. A problem the editor
 * has nothing to open for is text.
 */
export const EntityNameDiagnostics = ({
  problems,
}: {
  problems: EntityNameProblem[];
}) => {
  const { setActiveComponentId } = use(ActiveNetContext);
  const { selectItem, clearSelection } = useEditorActions();
  const [isExpanded, setIsExpanded] = useState(true);

  return (
    <DiagnosticsGroup
      label="Names"
      count={describeSeverityCounts({
        error: problems.length,
        warning: 0,
        info: 0,
      })}
      hasErrors
      expanded={isExpanded}
      onToggle={() => setIsExpanded((expanded) => !expanded)}
    >
      <ul className={diagnosticsListStyle}>
        {problems.map((problem, index) => {
          const reveal = revealOfEntityNameProblem(problem);
          return (
            <li
              // The list is derived afresh on every render, and one entity
              // can have two problems: a name that is not valid and is shared.
              // eslint-disable-next-line react/no-array-index-key
              key={index}
              className={diagnosticItemStyle}
            >
              {reveal ? (
                <button
                  type="button"
                  onClick={() => {
                    setActiveComponentId(reveal.componentId);
                    if (reveal.selection) {
                      selectItem(reveal.selection);
                    } else {
                      clearSelection();
                    }
                  }}
                  className={cx(diagnosticButtonStyle, problemTextStyle)}
                  data-severity="error"
                >
                  <span className={bulletStyle}>•</span>
                  {problem.message}
                </button>
              ) : (
                <div
                  className={cx(diagnosticTextStyle, problemTextStyle)}
                  data-severity="error"
                >
                  <span className={bulletStyle}>•</span>
                  {problem.message}
                </div>
              )}
            </li>
          );
        })}
      </ul>
    </DiagnosticsGroup>
  );
};
