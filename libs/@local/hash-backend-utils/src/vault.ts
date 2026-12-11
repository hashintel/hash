import { Sha256 } from "@aws-crypto/sha256-js";
import { defaultProvider as credentialProvider } from "@aws-sdk/credential-provider-node";
import { HttpRequest, type IHttpRequest } from "@smithy/protocol-http";
import { SignatureV4 } from "@smithy/signature-v4";
import { type AxiosInstance } from "axios";
import axios, { AxiosError, AxiosHeaders } from "axios";

import { stringifyError } from "@local/hash-isomorphic-utils/stringify-error";

import type { Logger } from "./logger.js";
import type { ActorEntityUuid } from "@blockprotocol/type-system";

const toBase64 = (str: string) => Buffer.from(str, "utf8").toString("base64");

/**
 * Vault mount path validation regex based on HashiCorp Vault's GenericNameRegex.
 * @see https://github.com/hashicorp/vault/blob/main/sdk/framework/path.go
 *
 * Allows: alphanumeric, underscore, hyphen (middle), period (middle)
 * Must start and end with alphanumeric or underscore.
 */
const vaultMountPathRegex = /^[a-zA-Z0-9_]([a-zA-Z0-9_.-]*[a-zA-Z0-9_])?$/;

/**
 * Normalizes and validates a Vault mount path.
 * - Trims whitespace
 * - Removes leading/trailing slashes
 * - Validates against Vault's allowed characters
 *
 * @returns The normalized path, or undefined if invalid/empty
 */
const normalizeVaultMountPath = (path: string): string | undefined => {
  const normalized = path.trim().replace(/^\/|\/$/g, "");
  if (!normalized || !vaultMountPathRegex.test(normalized)) {
    return undefined;
  }
  return normalized;
};

type VaultLoginResult = {
  client_token: string;
  lease_duration: number; // seconds
  renewable: boolean;
};

type RenewableToken = {
  clientToken: string;
  /** When the token's lease ends, in milliseconds since the Unix epoch */
  leaseExpiresAtMs: number;
  renewable: boolean;
};

/**
 * What is safe to log of a failed request to Vault.
 *
 * An `AxiosError` carries the request's headers and body, and both `JSON.stringify` and the logger's own
 * expansion of errors include them. For a renewal that is the Vault token, and for a login the signed AWS request.
 */
const describeVaultRequestError = (error: unknown) => {
  if (!(error instanceof AxiosError)) {
    return `(Non-AxiosError): ${stringifyError(error)}`;
  }

  const responseBody: unknown = error.response?.data;
  const vaultErrors =
    typeof responseBody === "object" &&
    responseBody !== null &&
    "errors" in responseBody
      ? JSON.stringify(responseBody.errors)
      : "none";

  return `(AxiosError): ${error.message} (code: ${error.code ?? "none"}, status: ${error.response?.status ?? "none"}, Vault errors: ${vaultErrors})`;
};

/**
 * Construct a signed AWS GetCallerIdentity request and send it to Vault.
 *
 * Vault will forward the request to AWS, and provide a token if the returned identity matches the ARN of an IAM role bound to a Vault role.
 *
 * @see https://developer.hashicorp.com/vault/docs/auth/aws
 */
const loginToVaultViaIam = async (opts: {
  logger: Logger;
  vaultAddr: string;
}): Promise<RenewableToken> => {
  const unsigned = new HttpRequest({
    protocol: "https:",
    hostname: "sts.amazonaws.com",
    method: "POST",
    path: "/",
    headers: {
      host: "sts.amazonaws.com",
      "content-type": "application/x-www-form-urlencoded; charset=utf-8",
    },
    body: "Action=GetCallerIdentity&Version=2011-06-15",
  });

  const region = process.env.AWS_REGION;

  if (!region) {
    throw new Error(
      "Cannot login to Vault via IAM, AWS_REGION is not set in environment",
    );
  }

  const signer = new SignatureV4({
    credentials: credentialProvider(),
    service: "sts",
    region,
    sha256: Sha256,
  });

  /**
   * Sign the request to AWS. This does not involve a network call – it creates a hash using AWS's signing algorithm.
   * The access ID of the credentials are transmitted as plain text, so that when Vault forwards the request to AWS,
   * AWS can look up the secret key associated with the access ID and verify the request using the same algorithm.
   */
  let signed: IHttpRequest;
  try {
    signed = await signer.sign(unsigned);
  } catch {
    throw new Error(
      "Failed to sign AWS request – probably no suitable credentials in environment",
    );
  }

  /**
   * @see https://developer.hashicorp.com/vault/api-docs/auth/aws#login
   */
  const payload = {
    iam_http_request_method: signed.method,
    iam_request_url: toBase64(`https://${signed.hostname}${signed.path}`),
    iam_request_body: toBase64(signed.body as string),
    iam_request_headers: toBase64(JSON.stringify(signed.headers)),
  };

  const requestedAt = Date.now();

  try {
    const response = await axios.post<{ auth: VaultLoginResult }>(
      `${opts.vaultAddr}/v1/auth/aws/login`,
      payload,
      { timeout: 5000 },
    );

    const { client_token, lease_duration, renewable } = response.data.auth;

    return {
      clientToken: client_token,
      leaseExpiresAtMs: requestedAt + lease_duration * 1_000,
      renewable,
    };
  } catch (error) {
    opts.logger.error(
      `IAM auth failed on request to Vault: ${describeVaultRequestError(error)}`,
    );

    throw new Error("Failed to login to Vault via IAM");
  }
};

const renewToken = async (
  vaultAddr: string,
  token: string,
  logger: Logger,
): Promise<Omit<VaultLoginResult, "client_token">> => {
  try {
    const { data } = await axios.post<{
      auth: Omit<VaultLoginResult, "client_token">;
    }>(
      `${vaultAddr}/v1/auth/token/renew-self`,
      {},
      {
        headers: { "X-Vault-Token": token },
        timeout: 5000,
      },
    );

    return data.auth;
  } catch (error) {
    logger.error(
      `Failed to renew Vault token: ${describeVaultRequestError(error)}`,
    );

    throw new Error("Failed to renew Vault token");
  }
};

type VaultSecret<D = unknown> = {
  data: D;
  metadata: {
    created_time: string;
    custom_metadata: unknown;
    deletion_time: string;
    destroyed: boolean;
    version: number;
  };
};

const userSecretPathPrefix = "users";

const userSecretServices = ["clay", "google", "linear"] as const;

export type UserSecretService = (typeof userSecretServices)[number];

type UserSecretPath =
  `${typeof userSecretPathPrefix}/${ActorEntityUuid}/${UserSecretService}/${string}`;

/**
 * Axios and Vault resolve dot segments, backslashes and percent-encoding before routing, so a segment
 * outside this set could address a different user's secret than the one the path names.
 */
const userSecretPathSegmentRegex = /^[a-zA-Z0-9_.-]+$/;

const isUserSecretService = (value: string): value is UserSecretService =>
  userSecretServices.some((service) => service === value);

const parseUserSecretPath = (
  path: string,
): { accountId: string; service: UserSecretService } | null => {
  const segments = path.split("/");

  if (
    !segments.every(
      (segment) =>
        segment !== "." &&
        segment !== ".." &&
        userSecretPathSegmentRegex.test(segment),
    )
  ) {
    return null;
  }

  const [prefix, accountId, service, ...rest] = segments;

  if (
    prefix !== userSecretPathPrefix ||
    accountId === undefined ||
    service === undefined ||
    !isUserSecretService(service) ||
    rest.length === 0
  ) {
    return null;
  }

  return { accountId, service };
};

const invalidUserSecretPathMessage = `User secret path must have the form '${userSecretPathPrefix}/<accountId>/<service>/...' with service one of ${userSecretServices.map((service) => `'${service}'`).join(", ")}, and segments other than '.' or '..' containing only alphanumeric characters, underscores, hyphens, and periods`;

/** @throws if `path` isn't the path of a secret that belongs to `userAccountId` */
const assertOwnUserSecretPath = (
  path: string,
  userAccountId: ActorEntityUuid,
) => {
  const parsedPath = parseUserSecretPath(path);
  if (!parsedPath) {
    throw new Error(invalidUserSecretPathMessage);
  }

  if (parsedPath.accountId !== userAccountId) {
    throw new Error(
      `User accountId '${parsedPath.accountId}' in secret path does not match provided accountId '${userAccountId}'`,
    );
  }
};

export class VaultClient {
  readonly #vaultAddr: string;
  readonly #logger: Logger;
  readonly #secretMountPath: string;

  #client: AxiosInstance;
  #token: RenewableToken | string;
  #tokenRefreshPromise: Promise<void> | null = null;

  constructor(params: {
    endpoint: string;
    token: string | RenewableToken;
    logger: Logger;
    secretMountPath: string;
  }) {
    this.#vaultAddr = params.endpoint;
    this.#logger = params.logger;

    const normalizedMountPath = normalizeVaultMountPath(params.secretMountPath);
    if (!normalizedMountPath) {
      throw new Error(
        `Invalid secretMountPath "${params.secretMountPath}": must be non-empty and contain only alphanumeric characters, underscores, hyphens, and periods (hyphens/periods not at start/end)`,
      );
    }
    this.#secretMountPath = normalizedMountPath;

    this.#token = params.token;

    this.#client = axios.create({
      baseURL: `${params.endpoint}/v1`,
      headers: {
        "X-Vault-Token":
          typeof params.token === "string"
            ? params.token
            : params.token.clientToken,
      },
    });

    this.#client.interceptors.request.use(async (cfg) => {
      if (typeof this.#token === "string") {
        return cfg;
      }

      /**
       * Handle renewing the token if necessary.
       */
      await this.ensureToken();

      // eslint-disable-next-line no-param-reassign
      cfg.headers = new AxiosHeaders({
        ...cfg.headers,
        "X-Vault-Token":
          typeof this.#token === "string"
            ? this.#token
            : this.#token.clientToken,
      });

      return cfg;
    });

    this.#client.interceptors.response.use(
      (response) => response,
      (error: AxiosError<{ errors: string[] }>) => {
        const vaultErrorMessages =
          error.response?.status.toString() === "404"
            ? ["Secret not found"]
            : (error.response?.data.errors ?? [error.message]);

        return Promise.reject(
          new Error(`Vault API Error: ${vaultErrorMessages.join(", ")}`),
        );
      },
    );
  }

  private async ensureToken() {
    if (typeof this.#token === "string") {
      return;
    }

    const now = Date.now();

    if (now < this.#token.leaseExpiresAtMs - 60_000) {
      /**
       * The token is still valid for another minute, so we don't need to do anything.
       */
      return;
    }

    if (this.#tokenRefreshPromise) {
      await this.#tokenRefreshPromise;
      return;
    }

    this.#tokenRefreshPromise = (async () => {
      if (typeof this.#token === "string") {
        return;
      }

      if (this.#token.renewable) {
        try {
          const renewedToken = await renewToken(
            this.#vaultAddr,
            this.#token.clientToken,
            this.#logger,
          );

          this.#token.leaseExpiresAtMs =
            now + renewedToken.lease_duration * 1_000;

          this.#token.renewable = renewedToken.renewable;
          return;
        } catch {
          this.#logger.warn("Failed to renew token, falling back to login");
        }
      }

      this.#token = await loginToVaultViaIam({
        vaultAddr: this.#vaultAddr,
        logger: this.#logger,
      });
    })().finally(() => {
      this.#tokenRefreshPromise = null;
    });

    await this.#tokenRefreshPromise;
  }

  async write<D extends object = Record<"value", string>>(params: {
    path: UserSecretPath;
    data: D;
  }): Promise<VaultSecret<D>> {
    const { path, data } = params;

    if (!parseUserSecretPath(path)) {
      throw new Error(invalidUserSecretPathMessage);
    }

    const response = await this.#client.post<{ data: VaultSecret["metadata"] }>(
      `/${this.#secretMountPath}/data/${path}`,
      { data },
    );

    return {
      data,
      metadata: response.data.data,
    };
  }

  async read<D = unknown>(params: {
    path: string;
    userAccountId: ActorEntityUuid;
  }): Promise<VaultSecret<D>> {
    const { path } = params;

    assertOwnUserSecretPath(path, params.userAccountId);

    const response = await this.#client.get<{ data: VaultSecret<D> }>(
      `/${this.#secretMountPath}/data/${path}`,
    );

    return response.data.data;
  }

  /**
   * Permanently deletes a user's secret: every version of it, and its metadata. A write keeps the versions before
   * it, so this is the only way to leave nothing of a secret to read or restore.
   */
  async delete(params: {
    path: string;
    userAccountId: ActorEntityUuid;
  }): Promise<void> {
    const { path } = params;

    assertOwnUserSecretPath(path, params.userAccountId);

    await this.#client.delete(`/${this.#secretMountPath}/metadata/${path}`);
  }
}

export const createVaultClient = async ({ logger }: { logger: Logger }) => {
  if (
    !process.env.HASH_VAULT_HOST ||
    !process.env.HASH_VAULT_PORT ||
    !process.env.HASH_VAULT_MOUNT_PATH
  ) {
    logger.info(
      "No HASH_VAULT_HOST, HASH_VAULT_PORT, or HASH_VAULT_MOUNT_PATH provided, skipping Vault client creation",
    );
    return undefined;
  }

  const secretMountPath = normalizeVaultMountPath(
    process.env.HASH_VAULT_MOUNT_PATH,
  );
  if (!secretMountPath) {
    logger.error(
      `Invalid HASH_VAULT_MOUNT_PATH "${process.env.HASH_VAULT_MOUNT_PATH}": must contain only alphanumeric characters, underscores, hyphens, and periods (hyphens/periods not at start/end)`,
    );
    return undefined;
  }

  if (!process.env.HASH_VAULT_ROOT_TOKEN) {
    logger.info("No Vault root token provided, attempting IAM auth");

    try {
      const token = await loginToVaultViaIam({
        vaultAddr: `${process.env.HASH_VAULT_HOST}:${process.env.HASH_VAULT_PORT}`,
        logger,
      });

      logger.info("Successfully logged in to Vault via IAM");

      return new VaultClient({
        endpoint: `${process.env.HASH_VAULT_HOST}:${process.env.HASH_VAULT_PORT}`,
        token,
        logger,
        secretMountPath,
      });
    } catch (error) {
      logger.error("Failed to login to Vault via IAM", { error });

      return undefined;
    }
  }

  logger.info(
    "Creating Vault client with HASH_VAULT_ROOT_TOKEN from environment",
  );

  return new VaultClient({
    endpoint: `${process.env.HASH_VAULT_HOST}:${process.env.HASH_VAULT_PORT}`,
    token: process.env.HASH_VAULT_ROOT_TOKEN,
    logger,
    secretMountPath,
  });
};

export const createUserSecretPath = ({
  accountId,
  restOfPath,
  service,
}: {
  /** The user's accountId */
  accountId: ActorEntityUuid;
  /** The rest of the path to the secret, determined by the service. May contain multiple segments. */
  restOfPath: string;
  /** The service the secret is for */
  service: UserSecretService;
}): UserSecretPath => {
  return `${userSecretPathPrefix}/${accountId}/${service}/${restOfPath.replace(/^\//, "")}`;
};
