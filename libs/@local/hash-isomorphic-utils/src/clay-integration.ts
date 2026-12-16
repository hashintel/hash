/**
 * The API's route for a user's connection to Clay: `GET` returns its routine IDs but never the API key, `POST` connects
 * Clay with the user's API key and routine IDs, or updates any field of their existing connection, and `DELETE`
 * removes the connection and erases its secret.
 *
 * Sent to a REST route, as Google's credentials are, and not in a GraphQL mutation: the API records the variables of
 * GraphQL requests in its traces and error reports.
 */
export const clayConnectionPath = "/integrations/clay/connection";

/**
 * Matches a Clay routine ID with its `function:` prefix (such as `function:t_0tl34l4vNGV6s6b3bUB`), rejecting path
 * separators, query characters, and whitespace since the Clay client interpolates the ID into a URL segment.
 */
const clayRoutineIdPattern = /^function:[A-Za-z0-9_-]+$/;

export const isValidClayRoutineId = (value: string): boolean =>
  clayRoutineIdPattern.test(value);

/** What each routine a connection can hold is called, by the field the connection's API names it with. */
export const clayRoutineLabels = {
  enrichCompanyRoutineId: "Enrich company",
  enrichPersonRoutineId: "Enrich person",
} as const;

export type ClayRoutineField = keyof typeof clayRoutineLabels;

export const getInvalidClayRoutineIdMessage = (field: ClayRoutineField) =>
  `The ${clayRoutineLabels[field]} routine ID must start with function: (for example, function:t_...).`;

type ErrorResponse = { error: string };

/**
 * A connection needs an API key and at least one routine ID: each step uses only its own routine. A routine ID that is
 * left out keeps its saved value, and one that is empty removes it.
 */
export type ConnectClayRequest = {
  apiKey?: string;
} & Partial<Record<ClayRoutineField, string>>;

export type ClayConnectionResponse =
  | { connected: false }
  | ({ connected: true } & Record<ClayRoutineField, string | null>)
  | ErrorResponse;

export type ConnectClayResponse = { connected: true } | ErrorResponse;

export type DisconnectClayResponse = { connected: false } | ErrorResponse;
