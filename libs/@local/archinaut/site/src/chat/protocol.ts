/**
 * The agent API's wire types, taken from the server so the two cannot
 * drift. Types only: nothing of the server reaches the browser bundle.
 */

export type {
  AgentSettings,
  ServerEvent,
} from "../../../src/agent/server/handler";
export type { Proposal } from "../../../src/agent/server/conversations";
export type { CatalogueEntry } from "../../../src/agent/model/registry";
export type { Effort, Usage } from "../../../src/agent/model/provider";
export type {
  ViewEdge,
  ViewGraph,
  ViewNode,
} from "../../../src/agent/view-spec";
