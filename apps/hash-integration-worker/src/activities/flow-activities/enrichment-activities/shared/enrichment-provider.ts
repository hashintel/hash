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
import { getClayApiKey } from "@local/hash-backend-utils/integrations/clay-integration";
import { stringifyError } from "@local/hash-isomorphic-utils/stringify-error";

import { EnrichmentError } from "./run-enrichment.js";

import type { EnrichmentLookup } from "./run-enrichment.js";
import type { ActorEntityUuid } from "@blockprotocol/type-system";
import type { VaultClient } from "@local/hash-backend-utils/vault";
import type { GraphApi } from "@local/hash-graph-client";

/** What the provider reads a user's connection to it with. */
export type EnrichmentProviderServices = {
  graphApiClient: GraphApi;
  /** Absent on a worker without Vault, which can't read any user's connection. */
  vaultClient: VaultClient | undefined;
};

/** Whose lookup it is: the user the flow runs as, whose connection to the provider pays for it. */
type LookupOwner = EnrichmentProviderServices & {
  /**
   * Called when the lookup first needs the user's connection, so that a failure to tell who the user is fails the
   * lookup as an unreadable connection does, and not the attempt, which couldn't then be retried.
   */
  getUserAccountId: () => Promise<ActorEntityUuid>;
};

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

/** Read on each use, not at startup, so that a worker without Clay settings still starts and runs other actions. */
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

/**
 * A Clay client with the API key the user connected under Settings > Integrations, which pays for what it looks up.
 *
 * There is no key that the instance's users share: their use of one would have to be metered first.
 */
const connect = async ({
  graphApiClient,
  getUserAccountId,
  vaultClient,
}: LookupOwner) => {
  if (!vaultClient) {
    throw new EnrichmentError(
      "notConfigured",
      "This HASH instance can't read the Clay API keys its users connect: its integration worker has no access to Vault.",
    );
  }

  let apiKey;

  try {
    apiKey = await getClayApiKey({
      graphApiClient,
      userAccountId: await getUserAccountId(),
      vaultClient,
    });
  } catch (error) {
    throw new EnrichmentError(
      "unavailable",
      `The Clay API key of the user this flow runs as couldn't be read: ${stringifyError(error)}`,
      { cause: error },
    );
  }

  if (!apiKey) {
    throw new EnrichmentError(
      "notConfigured",
      "The user this flow runs as hasn't connected Clay. Once the Clay integration is enabled for their account, they can add their Clay API key under Settings > Integrations.",
    );
  }

  return createClayClient({ apiKey });
};

const toEnrichmentError = (error: unknown) =>
  error instanceof ClayRequestError
    ? new EnrichmentError(error.outcome, error.message, { cause: error })
    : error;

/**
 * Makes lookups of one item of a Clay routine, whose result `parseResult` reads, returning `null` for no match, or
 * throwing for a result of another shape, which fails the lookup. Each lookup is one user's, and reads their
 * connection to Clay once, however often it is polled.
 */
const createRoutineLookup =
  <Input, Result>({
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
  }) =>
  (owner: LookupOwner): EnrichmentLookup<Input, Result> => {
    let connecting: ReturnType<typeof connect> | undefined;

    const getConnection = () => {
      connecting ??= connect(owner).catch((error: unknown) => {
        /* Not kept, so that the next poll tries again. */
        connecting = undefined;
        throw error;
      });

      return connecting;
    };

    return {
      start: async (input) => {
        const routineId = readEnv(routineIdEnvName, purpose);

        const client = await getConnection();

        try {
          return await client.submitRoutineRun(routineId, [
            { id: itemId, inputs: buildInputs(input) },
          ]);
        } catch (error) {
          throw toEnrichmentError(error);
        }
      },
      getRunState: async (runId) => {
        const client = await getConnection();

        let results;

        try {
          results = await client.getRoutineRunResults(runId);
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
    };
  };

/** Makes a user's lookup of a company by its domain or LinkedIn URL, with Clay's Enrich Company routine. */
export const createCompanyEnrichment = createRoutineLookup<
  string,
  EnrichedCompany
>({
  purpose: "enrich companies",
  routineIdEnvName: "CLAY_ENRICH_COMPANY_ROUTINE_ID",
  buildInputs: buildEnrichCompanyInputs,
  /* A `ClayCompany` has the same fields as an `EnrichedCompany`. */
  parseResult: parseEnrichCompanyResult,
});
