import {
  browserExecutedToolNames,
  browserToolFacts,
  brunchTools,
} from "@hashintel/brunch-agent";
import { getLatestNetDefinitionToolName } from "@hashintel/petrinaut-core";

/**
 * Which calls may share one model response, as provider admission checks
 * them before any call runs.
 */

/** The server tools a response may carry beside browser calls. */
export const mixedToolNames: ReadonlySet<string> = new Set([
  ...browserExecutedToolNames,
  brunchTools.ping,
  brunchTools.ledgerCommit,
  // The Ledger map and the basis query under each agent's name.
  brunchTools.ledgerCompile,
  brunchTools.ledgerQuery,
  brunchTools.activateSkill,
  brunchTools.readSkillResource,
  brunchTools.queryBasis,
  brunchTools.ledgerQueryBasis,
]);

/** Every read of the net, whichever agent's. */
const netReadToolNames = [...browserExecutedToolNames].filter(
  (toolName) => browserToolFacts(toolName).observesNet,
);

/** Running these beside their dependency would answer from the previous result. */
export const dependentToolNames: ReadonlyMap<string, readonly string[]> =
  new Map([
    [brunchTools.queryBasis, netReadToolNames],
    [brunchTools.ledgerQueryBasis, netReadToolNames],
    [brunchTools.ledgerCompile, [brunchTools.ledgerCommit]],
    [brunchTools.ledgerQuery, [brunchTools.ledgerCommit]],
    [brunchTools.draftPetrinautExperiment, [getLatestNetDefinitionToolName]],
  ]);
