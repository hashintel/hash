/** The most entities a flow step reads from the graph. More fails the step, rather than leaving some out. */
export const maxEntitiesPerStep = 100_000;

/** The most entities a Draft message step gives the model as context. More fails the step, rather than leaving some out. */
export const maxDraftMessageEntities = 20;

/** The most entities a Classify step sorts into a category together. More fails the step, rather than leaving some out. */
export const maxClassifyEntities = 20;

/**
 * Validation runs synchronously for each listed flow. Skip traversals, one per step and one more per connection that
 * takes a step's output, each visit at most 4096 connections, even across nested scopes.
 */
export const maxFlowSteps = 512;
export const maxFlowConnections = 4096;
