/**
 * The provider behind the enrichment actions, Clay. The only module that knows about it: the actions and
 * `run-enrichment.ts` see provider-neutral lookups and results.
 */
import {
  buildEnrichCompanyInputs,
  ClayRequestError,
  createClayClient,
  parseEnrichCompanyResult,
} from "@local/hash-backend-utils/integrations/clay";

import { EnrichmentError } from "./run-enrichment.js";

import type { EnrichmentLookup } from "./run-enrichment.js";

/** What is known about a company. Each field is absent if the provider didn't return it. */
export type EnrichedCompany = {
  name?: string;
  description?: string;
  industry?: string;
  website?: string;
  domain?: string;
  employeeCount?: number;
  /** A range such as `11-50 employees`. */
  size?: string;
  /** An ISO 3166-1 alpha-2 code such as `GB`. */
  country?: string;
  /** The year the company was founded. */
  founded?: number;
};

/** A run has one item, as each step looks up one record. */
const itemId = "item";

/** Read on each use, not at startup, so that a worker without Clay credentials still starts and runs other actions. */
const readEnv = (name: string, purpose: string) => {
  const value = process.env[name]?.trim();

  if (!value) {
    throw new EnrichmentError(
      "notConfigured",
      `This HASH instance isn't set up to ${purpose}: its integration worker needs ${name}.`,
    );
  }

  return value;
};

const getClient = (purpose: string) =>
  createClayClient({ apiKey: readEnv("CLAY_API_KEY", purpose) });

const toEnrichmentError = (error: unknown) =>
  error instanceof ClayRequestError
    ? new EnrichmentError(error.outcome, error.message, { cause: error })
    : error;

/**
 * A lookup of one item of a Clay routine, whose result `parseResult` reads, returning `null` for no match, or throwing
 * for a result of another shape, which fails the lookup.
 */
const createRoutineLookup = <Input, Result>({
  purpose,
  routineIdEnvName,
  buildInputs,
  parseResult,
}: {
  /** Completes "This HASH instance isn't set up to …". */
  purpose: string;
  routineIdEnvName: string;
  buildInputs: (input: Input) => Record<string, unknown>;
  parseResult: (result: Record<string, unknown>) => Result | null;
}): EnrichmentLookup<Input, Result> => ({
  start: async (input) => {
    const routineId = readEnv(routineIdEnvName, purpose);

    try {
      return await getClient(purpose).submitRoutineRun(routineId, [
        { id: itemId, inputs: buildInputs(input) },
      ]);
    } catch (error) {
      throw toEnrichmentError(error);
    }
  },
  getRunState: async (runId) => {
    let results;

    try {
      results = await getClient(purpose).getRoutineRunResults(runId);
    } catch (error) {
      throw toEnrichmentError(error);
    }

    if (results.status === "in_progress") {
      return { status: "running" };
    }

    const item = results.items.get(itemId);

    if (!item) {
      return {
        status: "failed",
        reason: "Clay finished the run without a result for its item.",
      };
    }

    if (item.status === "failed") {
      return { status: "failed", reason: item.errorMessage };
    }

    let result;

    try {
      result = parseResult(item.result);
    } catch (error) {
      return {
        status: "failed",
        reason: `Clay's result couldn't be read: ${error instanceof Error ? error.message : String(error)}`,
      };
    }

    return result === null
      ? { status: "notFound" }
      : { status: "found", result };
  },
});

/** Looks a company up by its domain or LinkedIn URL, with Clay's Enrich Company routine. */
export const companyEnrichment = createRoutineLookup<string, EnrichedCompany>({
  purpose: "enrich companies",
  routineIdEnvName: "CLAY_ENRICH_COMPANY_ROUTINE_ID",
  buildInputs: buildEnrichCompanyInputs,
  /* A `ClayCompany` has the same fields as an `EnrichedCompany`. */
  parseResult: parseEnrichCompanyResult,
});
