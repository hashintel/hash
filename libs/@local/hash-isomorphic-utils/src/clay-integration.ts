/**
 * The API's route for a user's connection to Clay: `POST` connects Clay with an API key of the user's, or replaces
 * the key of their connection, and `DELETE` removes the connection and erases the key.
 *
 * The key is sent to a REST route, as Google's credentials are, and not in a GraphQL mutation: the API records the
 * variables of GraphQL requests in its traces and error reports.
 */
export const clayConnectionPath = "/integrations/clay/connection";

type ErrorResponse = { error: string };

export type ConnectClayRequest = {
  apiKey: string;
};

export type ConnectClayResponse = { connected: true } | ErrorResponse;

export type DisconnectClayResponse = { connected: false } | ErrorResponse;
