/**
 * The HTTP protocol through which the bound browser claims, leases and
 * settles a call the server issued to it, under
 * `<agent>/<brunchRoutes.browserCalls>/<toolCallId>`.
 */

import * as v from "valibot";

import { browserToolResultSchema } from "./browser-tool-result";

import type { ResolvedElementIds } from "../petrinaut/resolved-element-ids";

/** Why a claimed call ended without a result: never started, refused as stale, or failed. */
const browserCallFailureDispositions = [
  "unstarted",
  "stale",
  "failed",
] as const;

export type BrowserCallFailureDisposition =
  (typeof browserCallFailureDispositions)[number];

/** What the server returns to the browser that claims an issued call. */
export interface BrowserCallClaim {
  /** One-use proof of the claim, sent back with every later request. */
  readonly capability: string;
  readonly binding: string;
  readonly toolName: string;
  readonly input: unknown;
  /** The document revision the model last saw; a change from any other is refused. */
  readonly expectedRevision?: string;
  /**
   * What the model's short element IDs resolved to. The issued input holds
   * the stored IDs; the browser applies this map to the model's own call
   * before comparing the two.
   */
  readonly resolvedElementIds?: ResolvedElementIds;
}

export const browserCallLeaseBodySchema = v.object({
  capability: v.string(),
  binding: v.string(),
});

const outcomeEntries = {
  ...browserCallLeaseBodySchema.entries,
  toolName: v.string(),
  canonicalInput: v.unknown(),
};

export const browserCallResultBodySchema = v.object({
  ...outcomeEntries,
  ...browserToolResultSchema.entries,
});

export const browserCallFailureBodySchema = v.object({
  ...outcomeEntries,
  disposition: v.picklist(browserCallFailureDispositions),
});

export type BrowserCallLeaseBody = v.InferOutput<
  typeof browserCallLeaseBodySchema
>;
export type BrowserCallResultBody = v.InferOutput<
  typeof browserCallResultBodySchema
>;
export type BrowserCallFailureBody = v.InferOutput<
  typeof browserCallFailureBodySchema
>;
