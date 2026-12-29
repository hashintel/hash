import { useStore } from "../shared/use-store";
import { LanguageClientContext } from "./context";

import type { PetrinautLanguage } from "@hashintel/petrinaut-core";

/**
 * Bridge: republishes the language service of a Core instance through
 * {@link LanguageClientContext}. Reading its diagnostics here is what has the
 * language server follow the document for as long as this is mounted.
 */
export const LanguageClientProvider: React.FC<{
  children: React.ReactNode;
  language: PetrinautLanguage;
}> = ({ children, language }) => {
  const diagnostics = useStore(language.diagnostics);

  const value = {
    diagnostics,
    diagnosticsByUri: diagnostics.byUri,
    totalDiagnosticsCount: diagnostics.total,
    errorDiagnosticsCount: diagnostics.errorCount,
    notifyDocumentChanged: language.notifyDocumentChanged,
    requestCompletion: language.requestCompletion,
    requestHover: language.requestHover,
    requestSignatureHelp: language.requestSignatureHelp,
    requestDiagnostics: language.requestDiagnostics,
    netAnalysis: language.netAnalysis,
    requestHirArtifacts: language.requestHirArtifacts,
    requestScenarioHir: language.requestScenarioHir,
    requestFormatExpression: language.requestFormatExpression,
    requestConstraint: language.requestConstraint,
    requestVisualizerHir: language.requestVisualizerHir,
    initializeMetricSession: language.initializeMetricSession,
    initializeAdHocSession: language.initializeAdHocSession,
    updateAdHocSession: language.updateAdHocSession,
    killAdHocSession: language.killAdHocSession,
    updateMetricSession: language.updateMetricSession,
    killMetricSession: language.killMetricSession,
    initializeConstraintSession: language.initializeConstraintSession,
    updateConstraintSession: language.updateConstraintSession,
    killConstraintSession: language.killConstraintSession,
  };

  return (
    <LanguageClientContext value={value}>{children}</LanguageClientContext>
  );
};
