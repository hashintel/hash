/**
 * `@hashintel/brunch-agent`: the shared contracts that the Brunch agent app,
 * the Petrinaut website and HASH agree on. Browser-safe throughout; no part of
 * the library imports the Flue runtime, which
 * `apps/brunch-agent/test/architecture/import-direction.test.ts` enforces.
 * Flue tool definitions, the Petrinaut agent's guidance, routes and Hono
 * middleware live in the app; net-basis helpers, packaged HASH guidance and
 * Node HTTP helpers sit on `./agent/basis`, `./agent/hash-guidance` and
 * `./server/http`.
 */

export {
  brunchActorKeyStorageKey,
  brunchHeaders,
  brunchRoutes,
  brunchSignals,
  brunchTools,
  localUiActorKey,
  previewConversationIdPrefix,
} from "./contracts/constants";
export * from "./contracts/conversation/identity";
export {
  offerAnswersToolDescription,
  offerIn,
  zOfferAnswersInput,
} from "./contracts/conversation/offer-answers";
export {
  optionsFor,
  questionKinds,
  spokenQuestion,
  type OfferedQuestion,
  type OfferedQuestions,
} from "./contracts/conversation/question-kinds";
export * from "./contracts/conversation/client-tools";
export {
  hashBaseEntityId,
  hashEntityCountDefaultExamples,
  hashEntityCountDefaultGroups,
  hashEntityCountDefaultJoinEntities,
  hashEntityCountGroupByPath,
  hashEntityCountInputSchema,
  hashEntityCountJoinResultSchema,
  hashEntityCountMaxExamples,
  hashEntityCountMaxGroups,
  hashEntityCountMaxJoinEntities,
  hashEntityCountMaxJoinLinkTypes,
  hashEntityCountMaxJoinRequests,
  hashEntityCountMaxPathSteps,
  hashEntityCountMaxWhereConditions,
  hashEntityCountResultSchema,
  hashEntityCountWhereConditions,
  hashEntityReadDefaultLimit,
  hashEntityReadDefaultTraversalDepth,
  hashEntityReadInputSchema,
  hashEntityReadMaxFullValuesFor,
  hashEntityReadMaxLimit,
  hashEntityReadMaxPayloadBytes,
  hashEntityReadMaxTraversalDepth,
  hashEntityReadOversizedSchema,
  hashEntityReadPageFields,
  hashEntityReadResultSchema,
  hashEntityTypeReadDefaultLimit,
  hashEntityTypeReadInputSchema,
  hashEntityTypeReadLatestOnly,
  hashEntityTypeReadOversizedSchema,
  hashEntityTypeReadPageFields,
  hashEntityTypeReadResultSchema,
  hashEntityTypeSelectorKind,
  hashIsPublishedVersionedUrl,
  hashPropertyBaseUrl,
  hashPropertySlug,
  hashReadDefaultMaxTokens,
  hashReadFailureSchema,
  hashReadFieldList,
  hashReadLabelPreviewLength,
  hashReadMaxMaxTokens,
  hashReadMinMaxTokens,
  hashReadOversizedSchema,
  hashWebReadInputSchema,
  hashWebReadResultSchema,
  parseHashEntityCountInput,
  parseHashEntityReadInput,
  parseHashEntityTypeReadInput,
  parseHashWebReadInput,
  type HashEntityCountInput,
  type HashEntityCountJoinEntity,
  type HashEntityCountJoinGroup,
  type HashEntityCountJoinRead,
  type HashEntityCountJoinResult,
  type HashEntityCountResult,
  type HashEntityCountStep,
  type HashEntityCountWhereCondition,
  type HashEntityReadInput,
  type HashEntityReadOversized,
  type HashEntityReadResult,
  type HashEntityTypeReadInput,
  type HashEntityTypeReadOversized,
  type HashEntityTypeReadResult,
  type HashReadFailure,
  type HashReadOversized,
  type HashWebReadResult,
  type HashWebScope,
} from "./contracts/hosts/hash/graph-reads";
export {
  runHashEntityJoinCount,
  type HashJoinEndpointAnchor,
  type HashJoinEntity,
  type HashJoinGraph,
  type HashJoinTypeSelector,
} from "./contracts/hosts/hash/join-count";
export {
  hashSaveDescription,
  hashSaveForModel,
  hashSaveUnconfirmedNote,
  hashSaveInputSchema,
  parseHashSaveInput,
  parseHashSaveOutcome,
  versionLoadNote,
  type HashSaveForModel,
  type HashSaveOutcome,
} from "./contracts/hosts/hash/save";
export {
  hashNoNetViewRefusal,
  hashPetrinautPrimaryOperation,
  hashPetrinautTools,
  hashProcessEditorId,
  isHashPetrinautToolName,
  unknownEditorRefusal,
  type HashPetrinautToolName,
} from "./contracts/hosts/hash/petrinaut-tools";
export {
  hashEntityCountDescription,
  hashEntityCountToolResultForModel,
  hashEntityReadDescription,
  hashEntityReadEmptyNote,
  hashEntityReadForModel,
  hashEntityTypeReadDescription,
  hashEntityTypeReadForModel,
  hashReadFailureForModel,
  hashWebReadDescription,
  hashWebReadForModel,
} from "./contracts/hosts/hash/graph-reads-for-model";
export { hashEvidencedDescription } from "./contracts/hosts/hash/evidenced-description";
export * from "./contracts/conversation/ledger";
export {
  canonicalContent,
  parseClientToolResultMetadata,
  type ClientToolResultMetadata,
} from "./contracts/hosts/petrinaut/browser-metadata";
export {
  browserExecutedToolNames,
  browserToolFacts,
  canonicalCallsOf,
  type CanonicalPetrinautCall,
} from "./contracts/hosts/petrinaut/browser-executed-tools";
export { CANONICAL_PETRINAUT_TOOL_NAMES } from "./contracts/hosts/petrinaut/construction-tool-names";
export {
  readRecordedCall,
  recordedCanonicalCallsOf,
} from "./contracts/hosts/petrinaut/recorded-calls";
export {
  PETRINAUT_CONTEXTUAL_USER_MESSAGE_PREFIX,
  parsePetrinautUserMessageBody,
  petrinautContextualUserMessageBody,
  petrinautUserMessageText,
  type SubmissionContext,
} from "./contracts/hosts/petrinaut/contextual-user-message";
export {
  interviewBudgetSchema,
  type InterviewBudget,
} from "./contracts/hosts/petrinaut/interview-budget";
export {
  type EditorSelection,
  isSelectionItem,
  listedSelection,
  newestNonEmptySelection,
  parseSelection,
  petrinautSelectionLimits,
  selectionContextKey,
  shortenedSelectionLabel,
} from "./contracts/hosts/petrinaut/selection";
export {
  boundDirectiveLabel,
  decodeTypeElementDirectiveId,
  directiveLabelMaxLength,
  isReferenceKind,
  messageReferences,
  referenceDirectiveFormatter,
  typeElementDirectiveId,
  type MessageReference,
} from "./contracts/hosts/petrinaut/references";
export {
  parseVersionLoad,
  petrinautSubmissionContext,
  readPetrinautSubmissionContext,
  type PetrinautSubmissionContext,
  type VersionLoad,
} from "./contracts/hosts/petrinaut/submission-context";
export { validatePetrinautWordSpellings } from "./contracts/hosts/petrinaut/words";
export {
  noNetViewRefusalNaming,
  petrinautNoNetViewRefusal,
} from "./contracts/hosts/petrinaut/no-net-view-refusal";
export {
  fusionName,
  netReaderDescriptions,
  netReaderInputSchema,
  netReaderToolNames,
  parseNetReaderInput,
  netStructureOf,
  projectNetDefinition,
  type NetReaderLevel,
  type NetStructure,
} from "./contracts/hosts/petrinaut/net-readers";
export {
  isSameElement,
  netElementKey,
  netElementParentIn,
  parentChainOf,
  recordedNetChanges,
  recordedNetChangesInputKey,
  type NetElementParent,
  type RecordedElementChange,
  type RecordedNetChange,
  type RecordedUnestablishedChange,
  type ScopedNetElement,
} from "./contracts/hosts/petrinaut/recorded-net-changes";
export {
  arcDirections,
  generatedArcId,
  namesId,
  type ArcElement,
} from "./contracts/hosts/petrinaut/net-element-ids";
export {
  addressNamesElement,
  netElementLookupOf,
  type NetElement,
  type NetElementLookup,
} from "./contracts/hosts/petrinaut/net-element-lookup";
export {
  netElementKinds,
  petrinautToolEffects,
  type PetrinautToolCapability,
} from "./contracts/hosts/petrinaut/petrinaut-tool-effects";
export {
  sdcpnInitialDataSchema,
  type BrowserContext,
  type SdcpnInitialData,
} from "./contracts/hosts/petrinaut/initial-data";
export {
  draftPetrinautExperimentDescription,
  draftPetrinautExperimentInputSchema,
  draftPetrinautExperimentOutputSchema,
  draftPetrinautExperimentRequiresNetReadRefusal,
  type DraftPetrinautExperimentInput,
  type DraftPetrinautExperimentOutput,
} from "./contracts/hosts/petrinaut/draft-experiment";
export * from "./contracts/hosts/petrinaut/interview-budget-levels";
export * from "./contracts/voice/voice-settings";
