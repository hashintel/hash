/**
 * The API's route for a user's connection to Clay: `GET` returns its routine IDs but never the API key, `POST` connects
 * Clay with the user's API key and routine IDs, or updates either field of their existing connection, and `DELETE`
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

export const invalidClayRoutineIdMessage =
  "The Enrich company routine ID must start with function: (for example, function:t_...).";

type ErrorResponse = { error: string };

export type ConnectClayRequest = {
  apiKey?: string;
  enrichCompanyRoutineId?: string;
};

export type ClayConnectionResponse =
  | { connected: false }
  | { connected: true; enrichCompanyRoutineId: string | null }
  | ErrorResponse;

export type ConnectClayResponse = { connected: true } | ErrorResponse;

export type DisconnectClayResponse = { connected: false } | ErrorResponse;
