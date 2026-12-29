/**
 * The route-encoded Ledger: entities, claims and reflections
 * appended through `ledger_commit` entries queues. Everything here derives
 * from conversation history and loads without Flue, so the browser renders the
 * same projection the server compiles.
 */

export {
  droppedAddressKinds,
  droppedKindsNote,
  ledgerAppendSchemaWith,
  ledgerAppendSchema,
  readRecordedLedgerAppend,
  safeParseLedgerAppend,
  type LedgerAppend,
  type LedgerAppendIssue,
} from "./ledger/append";
export {
  ledgerCommentSchema,
  ledgerCommentsMessage,
  ledgerCommentsVersionLoad,
  parseLedgerComments,
  withoutLedgerCommentsVersionLoad,
  type LedgerComment,
} from "./ledger/comments";
export {
  foldCommits,
  isRefusedLedgerCommit,
  latestLedgerTurnId,
  ledgerAppendOutputSchema,
  prepareAppend,
  type FoldedLedger,
  type LedgerHistory,
  type LedgerHistoryMessage,
} from "./ledger/commits";
export {
  listsChange,
  netChangeCoverage,
  reflectionNamesChangeWith,
  turnUnexplainedChanges,
  unexplainedChangesSchema,
  unexplainedChangesTo,
  type NetChangeCoverage,
  type UnexplainedChanges,
} from "./ledger/net-change-coverage";
export {
  signalUnexplainedChanges,
  turnEndMessage,
  turnEndUnexplainedChanges,
  unexplainedChangesMessage,
} from "./ledger/turn-end-check";
export { turnIdsOf } from "./ledger/turns";
export {
  latestTurnChanges,
  type LedgerChange,
} from "./ledger/latest-turn-changes";
export { claimSchema } from "./ledger/elicitation/claims";
export { entitySchema, entityKindSchema } from "./ledger/elicitation/entities";
export {
  reflectionSchema,
  type NetElementAddress,
} from "./ledger/construction/reflections";
export {
  originSchemaWith,
  originSchema,
  statusSchema,
} from "./ledger/shared/epistemics";
export {
  basisDeclaredAlsoThroughParentReason,
  basisDeclaredThroughParentReason,
  basisQueryAmbiguousTypeElementReason,
  basisQueryReasons,
  queryBasisToolDescription,
  vBasisQueryInput,
  type BasisQuerySelector,
} from "./ledger/basis-query";
export {
  commitToolDescription,
  compileToolDescription,
} from "./ledger/tool-descriptions";
export { traceLedger, type LedgerTrace } from "./ledger/trace";
export * from "./ledger/projection";
