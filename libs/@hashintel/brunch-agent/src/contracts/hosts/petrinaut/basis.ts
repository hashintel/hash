/**
 * The Petrinaut basis rules a host applies to its own record of browser
 * results, without a Flue snapshot: which settled result shows the model the
 * net, and what it shows; which element a basis query names in that view; and
 * the Ledger trace as the model reads it.
 */

export {
  latestNetDefinition,
  mayShowNet,
  netResultView,
  type LatestNetDefinition,
  type NetResultCall,
  type NetResultView,
} from "./basis/net-view";
export {
  basisQueryTarget,
  basisTraceForModel,
  type BasisQueryCandidate,
  type BasisQueryElement,
  type BasisQueryTarget,
  type BasisRecordForModel,
  type BasisTrace,
  type BasisTraceForModel,
} from "./basis/query-basis";
