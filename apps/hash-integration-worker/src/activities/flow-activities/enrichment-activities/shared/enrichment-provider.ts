/**
 * The provider behind the enrichment actions, Clay. The only module that knows about it: the actions and
 * `run-enrichment.ts` see provider-neutral lookups and results.
 */
import {
  buildEnrichCompanyInputs,
  buildEnrichPersonInputs,
  ClayRequestError,
  createClayClient,
  parseEnrichCompanyResult,
  parseEnrichPersonResult,
} from "@local/hash-backend-utils/integrations/clay";
import { getClayConnection } from "@local/hash-backend-utils/integrations/clay-integration";
import { isValidClayRoutineId } from "@local/hash-isomorphic-utils/clay-integration";

import { EnrichmentError } from "./run-enrichment.js";

import type { EnrichmentLookup } from "./run-enrichment.js";
import type { ActorEntityUuid } from "@blockprotocol/type-system";
import type { ClayRoutineIds } from "@local/hash-backend-utils/integrations/clay-integration";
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

/** What is known about a person. Each field is absent if the provider didn't return it. */
export type EnrichedPerson = {
  name?: string;
  /** The title of the person's current role. */
  title?: string;
  /** The tagline the person gives themselves, which isn't necessarily their current role. */
  headline?: string;
  linkedInUrl?: string;
  /** The name of the company of the person's current role. */
  companyName?: string;
  /** The domain of the company of the person's current role. */
  companyDomain?: string;
};

/** Who to look a person up by: at least one of the two. */
export type PersonIdentifiers = {
  email?: string;
  linkedInUrl?: string;
};

/** A run has one item, as each step looks up one record. */
const itemId = "item";

/**
 * A Clay client and workspace routine IDs from the connection the user saved under Settings > Integrations, which
 * pays for what it looks up.
 *
 * There is no shared key or instance-wide routine ID: Clay keys and table-function routine IDs are workspace-scoped,
 * and a shared paid key would have to be metered first.
 */
const connect = async ({
  graphApiClient,
  getUserAccountId,
  vaultClient,
}: LookupOwner) => {
  if (!vaultClient) {
    throw new EnrichmentError(
      "notConfigured",
      "This HASH instance can't read the Clay connections its users save: its integration worker has no access to Vault.",
    );
  }

  let connection;

  try {
    connection = await getClayConnection({
      graphApiClient,
      userAccountId: await getUserAccountId(),
      vaultClient,
    });
  } catch (error) {
    throw new EnrichmentError(
      "unavailable",
      /* The message reaches everyone who can read the flow run, so the error's details stay in its cause. */
      "The Clay connection of the user this flow runs as couldn't be read. Please try again.",
      { cause: error },
    );
  }

  if (!connection) {
    throw new EnrichmentError(
      "notConfigured",
      "The user this flow runs as hasn't connected Clay. Once the Clay integration is enabled for their account, they can add their Clay API key and routine IDs under Settings > Integrations.",
    );
  }

  return {
    client: createClayClient({ apiKey: connection.apiKey }),
    routineIds: connection.routineIds,
  };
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
    routineKey,
    routineLabel,
    buildInputs,
    parseResult,
  }: {
    routineKey: keyof ClayRoutineIds;
    routineLabel: string;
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
        const { client, routineIds } = await getConnection();
        const routineId = routineIds[routineKey];

        if (!routineId) {
          throw new EnrichmentError(
            "notConfigured",
            `The user this flow runs as hasn't configured a Clay ${routineLabel} routine ID. They can add it under Settings > Integrations > Clay.`,
          );
        }

        if (!isValidClayRoutineId(routineId)) {
          throw new EnrichmentError(
            "notConfigured",
            `The Clay ${routineLabel} routine ID of the user this flow runs as is invalid. They can update it under Settings > Integrations > Clay.`,
          );
        }

        try {
          return await client.submitRoutineRun(routineId, [
            { id: itemId, inputs: buildInputs(input) },
          ]);
        } catch (error) {
          throw toEnrichmentError(error);
        }
      },
      getRunState: async (runId) => {
        const { client } = await getConnection();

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

/** Makes a user's lookup of a company by its domain or LinkedIn URL, with their Clay Enrich Company routine. */
export const createCompanyEnrichment = createRoutineLookup<
  string,
  EnrichedCompany
>({
  routineKey: "enrichCompany",
  routineLabel: "Enrich company",
  buildInputs: buildEnrichCompanyInputs,
  /* A `ClayCompany` has the same fields as an `EnrichedCompany`. */
  parseResult: parseEnrichCompanyResult,
});

/**
 * Makes a user's lookup of a person by their email, their LinkedIn URL, or both, with their Clay Enrich person
 * routine. Their title and company are those of a role Clay reports as current, and absent otherwise.
 */
export const createPersonEnrichment = createRoutineLookup<
  PersonIdentifiers,
  EnrichedPerson
>({
  routineKey: "enrichPerson",
  routineLabel: "Enrich person",
  buildInputs: buildEnrichPersonInputs,
  /* A `ClayPerson` has the same fields as an `EnrichedPerson`. */
  parseResult: parseEnrichPersonResult,
});
