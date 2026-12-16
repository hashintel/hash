/**
 * The net DSL: a net written as text, with its parser, its checks, its
 * completion and its Monaco grammar. Experimental. The main entry does not
 * export it and nothing else in Core reads it.
 */
export { analyzeDsl, type DslAnalysis } from "./dsl/analyze";
export {
  completeDsl,
  type DslCompletion,
  type DslCompletionKind,
  type DslCompletions,
} from "./dsl/complete";
export { dslExamples, type DslExample } from "./dsl/examples";
export {
  dslLanguageConfiguration,
  dslLanguageExtensions,
  dslLanguageId,
  dslMonarchLanguage,
  type DslMonarchLanguage,
} from "./dsl/language";
export {
  dslFileExtension,
  type DslDeclaration,
  type DslDeclarationKind,
  type DslDiagnostic,
  type DslDocument,
} from "./dsl/syntax";
