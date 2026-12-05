import { use, useState } from "react";

import { cx } from "@hashintel/ds-helpers/css";

import { ActiveNetContext } from "../../../../../../../react/document/active-net-context";
import { useEditorActions } from "../../../../../../../react/state/editor-context";
import { problemTextStyle } from "../../../../../../shared/problem-severity";
import { DiagnosticsGroup } from "./diagnostics-group";
import { selectionOfEntityIdProblem } from "./entity-id-selection";
import { describeSeverityCounts } from "./severity-counts";
import {
  bulletStyle,
  diagnosticButtonStyle,
  diagnosticItemStyle,
  diagnosticsListStyle,
  diagnosticTextStyle,
} from "./styles";

import type { EntityIdProblem } from "@hashintel/petrinaut-core";

/**
 * The entities whose id cannot stand: an id that is not one of its kind, or
 * one another entity of its namespace has. Clicking a problem selects its
 * entity when the open net holds it and the selection can name it. Every
 * other problem is text. Each one is an error.
 */
export const EntityIdDiagnostics = ({
  problems,
}: {
  problems: EntityIdProblem[];
}) => {
  const { activeComponentId } = use(ActiveNetContext);
  const { selectItem } = useEditorActions();
  const [isExpanded, setIsExpanded] = useState(true);

  return (
    <DiagnosticsGroup
      label="IDs"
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
          const selection = selectionOfEntityIdProblem(
            problem,
            activeComponentId,
          );
          return (
            <li
              // The list is derived afresh on every render, and one entity
              // can have two problems: an id that is not valid and is shared.
              // eslint-disable-next-line react/no-array-index-key
              key={index}
              className={diagnosticItemStyle}
            >
              {selection ? (
                <button
                  type="button"
                  onClick={() => selectItem(selection)}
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
