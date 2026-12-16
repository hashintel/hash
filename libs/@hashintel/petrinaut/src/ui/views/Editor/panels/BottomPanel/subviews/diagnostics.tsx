import { use } from "react";

import { Banner } from "@hashintel/ds-components";
import { css, cx } from "@hashintel/ds-helpers/css";
import { netVisualizerId, parseDocumentUri } from "@hashintel/petrinaut-core";

import { ActiveNetContext } from "../../../../../../react/document/active-net-context";
import { useSDCPNState } from "../../../../../../react/document/sdcpn-context";
import { LanguageClientContext } from "../../../../../../react/lsp/context";
import { SimulationContext } from "../../../../../../react/simulation/context";
import { useEditorActions } from "../../../../../../react/state/editor-context";
import {
  useCodeNavigation,
  type CodePosition,
} from "../../../../../monaco/code-navigation-context";
import { problemTextStyle } from "../../../../../shared/problem-severity";
import { useKeptState } from "../../../../../shared/use-kept-state";
import { severityOfDiagnostic } from "../../../shared/diagnostic-severity";
import { useCompositionProblems } from "../../../shared/use-composition-problems";
import { useEntityNameProblems } from "../../../shared/use-entity-name-problems";
import { CompositionDiagnostics } from "./diagnostics/composition-diagnostics";
import { DiagnosticsGroup } from "./diagnostics/diagnostics-group";
import { EntityNameDiagnostics } from "./diagnostics/entity-name-diagnostics";
import {
  groupDiagnosticsByEntity,
  type EntityDiagnostics,
} from "./diagnostics/group-diagnostics";
import { NetClassSummary } from "./diagnostics/net-class-summary";
import { describeSeverityCounts } from "./diagnostics/severity-counts";
import {
  bulletStyle,
  diagnosticButtonStyle,
  diagnosticItemStyle,
  diagnosticsListStyle,
} from "./diagnostics/styles";

const emptyMessageStyle = css({
  color: "neutral.s100",
  fontStyle: "italic",
});

const itemGroupStyle = css({
  marginBottom: "[8px]",
});

const subTypeStyle = css({
  textStyle: "xs",
  fontWeight: "medium",
  color: "neutral.s105",
  marginBottom: "[2px]",
});

const positionStyle = css({
  color: "neutral.s100",
  marginLeft: "[8px]",
});

const simulationBannerStyle = css({
  marginBottom: "3",
});

const simulationErrorTextStyle = css({
  whiteSpace: "pre-wrap",
  wordBreak: "break-word",
  userSelect: "text",
  cursor: "text",
});

/**
 * DiagnosticsContent shows the full list of diagnostics grouped by entity.
 */
const DiagnosticsContent: React.FC = () => {
  const { diagnosticsByUri, totalDiagnosticsCount } = use(
    LanguageClientContext,
  );
  const petriNetDefinition = useSDCPNState(
    (document) => document.petriNetDefinition,
  );
  const getItemType = useSDCPNState((document) => document.getItemType);
  const { navigateTo, selectItem } = useEditorActions();
  const { setActiveComponentId } = use(ActiveNetContext);
  const codeNavigation = useCodeNavigation();
  const {
    state: simulationState,
    error: simulationError,
    errorItemId,
  } = use(SimulationContext);
  const compositionProblems = useCompositionProblems();
  const entityNameProblems = useEntityNameProblems();
  // The collapsed entities: none at first, and kept while the tab is
  // unmounted.
  const [collapsedEntities, setCollapsedEntities] = useKeptState<Set<string>>(
    "collapsed-diagnostics",
    new Set(),
  );

  const entities = groupDiagnosticsByEntity(
    diagnosticsByUri,
    petriNetDefinition,
  );
  const hasSimulationError = simulationState === "Error" && !!simulationError;

  // Clicking a diagnostic opens its code over the properties panel, with the
  // caret where the diagnostic starts. Where the code cannot be opened, as in
  // a profile that hides source code, it selects the entity.
  // A net's own visualizers are listed under their net: the click opens the
  // net, then the visualizer the diagnostic is in.
  const revealDiagnostic = (
    entity: EntityDiagnostics,
    uri: string,
    position: CodePosition,
  ) => {
    if (entity.entityType === "net") {
      setActiveComponentId(
        entity.entityId === netVisualizerId(null) ? null : entity.entityId,
      );
      const visualizerId = parseDocumentUri(uri)?.itemId;
      // The code of another net is not listed until that net is open, so its
      // visualizer is selected and shows its code without the caret placed.
      if (
        visualizerId !== undefined &&
        !codeNavigation.open(uri, { maximize: true, position })
      ) {
        selectItem({ type: "visualizer", id: visualizerId });
      }
      return;
    }
    if (!codeNavigation.open(uri, { maximize: true, position })) {
      selectItem({ type: entity.entityType, id: entity.entityId });
    }
  };

  const toggleEntity = (entityKey: string) => {
    setCollapsedEntities((prev) => {
      const next = new Set(prev);
      if (next.has(entityKey)) {
        next.delete(entityKey);
      } else {
        next.add(entityKey);
      }
      return next;
    });
  };

  if (
    totalDiagnosticsCount === 0 &&
    !hasSimulationError &&
    compositionProblems.length === 0 &&
    entityNameProblems.length === 0
  ) {
    return (
      <div className={emptyMessageStyle}>No errors detected in your model</div>
    );
  }

  return (
    <>
      {entityNameProblems.length > 0 && (
        <EntityNameDiagnostics problems={entityNameProblems} />
      )}
      {compositionProblems.length > 0 && (
        <CompositionDiagnostics problems={compositionProblems} />
      )}
      {/* Simulation runtime error */}
      {hasSimulationError && (
        <Banner tone="error" className={simulationBannerStyle}>
          <Banner.Description className={simulationErrorTextStyle}>
            {simulationError}
          </Banner.Description>
          {errorItemId && (
            <Banner.Actions>
              <Banner.ActionButton
                iconName="arrowRight"
                iconPosition="right"
                onClick={() => {
                  // The erroring item may have been deleted since the run;
                  // still switch to edit mode so the click always responds.
                  const itemType = getItemType(errorItemId);
                  navigateTo({
                    globalMode: "edit",
                    ...(itemType
                      ? {
                          selection: new Map([
                            [errorItemId, { type: itemType, id: errorItemId }],
                          ]),
                        }
                      : {}),
                  });
                }}
              >
                Edit Item
              </Banner.ActionButton>
            </Banner.Actions>
          )}
        </Banner>
      )}

      {entities.map((entity) => {
        const entityKey = `${entity.entityType}:${entity.entityId}`;

        return (
          <DiagnosticsGroup
            key={entityKey}
            label={entity.label}
            count={describeSeverityCounts(entity.counts)}
            hasErrors={entity.counts.error > 0}
            expanded={!collapsedEntities.has(entityKey)}
            onToggle={() => toggleEntity(entityKey)}
          >
            {entity.documents.map((codeDocument) => (
              <div key={codeDocument.uri} className={itemGroupStyle}>
                {codeDocument.part && (
                  <div className={subTypeStyle}>{codeDocument.part}</div>
                )}

                <ul className={diagnosticsListStyle}>
                  {codeDocument.diagnostics.map((diagnostic) => (
                    <li
                      key={`${diagnostic.range.start.line}:${diagnostic.range.start.character}-${diagnostic.code}`}
                      className={diagnosticItemStyle}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          revealDiagnostic(
                            entity,
                            codeDocument.uri,
                            diagnostic.range.start,
                          )
                        }
                        className={cx(diagnosticButtonStyle, problemTextStyle)}
                        data-severity={severityOfDiagnostic(diagnostic)}
                      >
                        <span className={bulletStyle}>•</span>
                        {diagnostic.message}
                        <span className={positionStyle}>
                          (Ln {diagnostic.range.start.line + 1}, Col{" "}
                          {diagnostic.range.start.character + 1})
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </DiagnosticsGroup>
        );
      })}
    </>
  );
};

/** The Diagnostics tab: the class of the net, then the problems in it. */
export const DiagnosticsPanel: React.FC = () => (
  <>
    <NetClassSummary />
    <DiagnosticsContent />
  </>
);
