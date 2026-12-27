/**
 * The API's route for a user's connection to Customer.io: `GET` returns the connected workspace and its region but
 * never the private key, `POST` connects Customer.io with the user's private key, replacing any connection they have,
 * and `DELETE` removes the connection and erases its secret.
 *
 * Sent to a REST route, as Clay's and Google's credentials are, and not in a GraphQL mutation: the API records the
 * variables of GraphQL requests in its traces and error reports.
 */
export const customerIoConnectionPath = "/integrations/customerio/connection";

/** The Customer.io data centres a workspace can be in. A private key names its own. */
export const customerIoRegions = ["eu", "us"] as const;

export type CustomerIoRegion = (typeof customerIoRegions)[number];

/** What a user reads each region as. */
export const customerIoRegionLabels: Record<CustomerIoRegion, string> = {
  eu: "EU data center",
  us: "US data center",
};

/**
 * The region of the workspace a Customer.io private key belongs to, from its prefix (`sk_eu_` or `sk_us_`), or `null`
 * if the value isn't a private key.
 */
export const getCustomerIoRegionFromKey = (
  privateKey: string,
): CustomerIoRegion | null =>
  customerIoRegions.find((region) => privateKey.startsWith(`sk_${region}_`)) ??
  null;

export const invalidCustomerIoKeyMessage =
  "That doesn't look like a private key. Private keys start with sk_eu_ or sk_us_.";

type ErrorResponse = { error: string };

/** The Customer.io workspace a connection's private key belongs to. */
export type CustomerIoWorkspace = {
  id: number;
  name: string;
  region: CustomerIoRegion;
};

export type ConnectCustomerIoRequest = {
  privateKey: string;
};

/** A user's connection as the API returns it, which is never with its private key. */
export type CustomerIoConnectionSettings =
  | { connected: false }
  | { connected: true; workspace: CustomerIoWorkspace };

export type CustomerIoConnectionResponse =
  | CustomerIoConnectionSettings
  | ErrorResponse;

export type ConnectCustomerIoResponse = { connected: true } | ErrorResponse;

export type DisconnectCustomerIoResponse = { connected: false } | ErrorResponse;
