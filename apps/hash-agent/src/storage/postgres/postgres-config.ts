/**
 * How the app reaches its PostgreSQL database, read from `HASH_AGENT_POSTGRES_*`.
 *
 * Deployed (`NODE_ENV=production`), every connection field is required and the
 * connection is TLS verified against the CA bundle at
 * `HASH_AGENT_POSTGRES_TLS_CA_PATH`, authenticated by password or by an RDS IAM
 * token signed fresh for each new connection, as `apps/brunch-agent` connects.
 * Locally, unset fields fall back to the compose Postgres (`infra/compose`) and
 * TLS is used only when a CA path is given. IAM authentication always needs
 * TLS: RDS accepts IAM tokens only over it.
 */
import { readFileSync } from "node:fs";

import { Signer, type SignerConfig } from "@aws-sdk/rds-signer";

import type { PoolConfig } from "pg";

export const postgresVariables = {
  host: "HASH_AGENT_POSTGRES_HOST",
  port: "HASH_AGENT_POSTGRES_PORT",
  database: "HASH_AGENT_POSTGRES_DATABASE",
  user: "HASH_AGENT_POSTGRES_USER",
  authMode: "HASH_AGENT_POSTGRES_AUTH_MODE",
  password: "HASH_AGENT_POSTGRES_PASSWORD",
  awsRegion: "HASH_AGENT_POSTGRES_AWS_REGION",
  tlsCaPath: "HASH_AGENT_POSTGRES_TLS_CA_PATH",
  schema: "HASH_AGENT_POSTGRES_SCHEMA",
} as const;

export type PostgresConfig = {
  readonly host: string;
  readonly port: number;
  readonly database: string;
  readonly user: string;
  readonly auth:
    | { readonly mode: "password"; readonly password: string }
    | { readonly mode: "iam"; readonly region: string };
  /** Absent only locally: a plain connection to the compose Postgres. */
  readonly tlsCaPath: string | undefined;
  /** The PostgreSQL schema holding the app's tables. */
  readonly schema: string;
};

export const defaultPostgresSchema = "hash_agent";

/** Schema names are interpolated into SQL, so only plain lowercase identifiers are accepted. */
const schemaNamePattern = /^[a-z_][a-z0-9_]{0,62}$/u;

export const assertSchemaName = (schema: string): string => {
  if (!schemaNamePattern.test(schema)) {
    throw new Error(
      `${postgresVariables.schema} must match ${schemaNamePattern.source}.`,
    );
  }
  return schema;
};

/**
 * A variable's value, absent when unset or empty. Names, hosts and paths are
 * trimmed; a secret (`verbatim`) is kept exactly as given, since whitespace
 * may be part of it.
 */
const valueOf = (
  environment: NodeJS.ProcessEnv,
  name: string,
  { verbatim = false } = {},
): string | undefined => {
  const value = verbatim ? environment[name] : environment[name]?.trim();
  return value === undefined || value.length === 0 ? undefined : value;
};

const required = (
  environment: NodeJS.ProcessEnv,
  name: string,
  options?: { verbatim?: boolean },
): string => {
  const value = valueOf(environment, name, options);
  if (value === undefined) {
    throw new Error(`Postgres configuration requires ${name}.`);
  }
  return value;
};

const absent = (environment: NodeJS.ProcessEnv, name: string): void => {
  if (environment[name] !== undefined) {
    throw new Error(`${name} does not apply to this Postgres configuration.`);
  }
};

const portOf = (name: string, source: string): number => {
  const port = /^\d+$/u.test(source) ? Number(source) : Number.NaN;
  if (!Number.isSafeInteger(port) || port < 1 || port > 65_535) {
    throw new Error(`${name} must be an integer between 1 and 65535.`);
  }
  return port;
};

export const loadPostgresConfig = (
  environment: NodeJS.ProcessEnv = process.env,
): PostgresConfig => {
  const production = environment.NODE_ENV === "production";
  // Locally, a field falls back to the compose Postgres's own variables, then to their defaults.
  const field = (
    name: string,
    local: () => string,
    options?: { verbatim?: boolean },
  ): string =>
    production
      ? required(environment, name, options)
      : (valueOf(environment, name, options) ?? local());

  const authMode = field(postgresVariables.authMode, () => "password");
  const tlsCaPath = production
    ? required(environment, postgresVariables.tlsCaPath)
    : valueOf(environment, postgresVariables.tlsCaPath);

  let auth: PostgresConfig["auth"];
  if (authMode === "password") {
    absent(environment, postgresVariables.awsRegion);
    auth = {
      mode: "password",
      password: field(
        postgresVariables.password,
        () =>
          valueOf(environment, "POSTGRES_PASSWORD", { verbatim: true }) ??
          "postgres",
        { verbatim: true },
      ),
    };
  } else if (authMode === "iam") {
    absent(environment, postgresVariables.password);
    if (tlsCaPath === undefined) {
      throw new Error(
        `IAM authentication requires ${postgresVariables.tlsCaPath}.`,
      );
    }
    auth = {
      mode: "iam",
      region: required(environment, postgresVariables.awsRegion),
    };
  } else {
    throw new Error(
      `${postgresVariables.authMode} must be either "password" or "iam".`,
    );
  }

  return {
    host: field(postgresVariables.host, () => "localhost"),
    port: portOf(
      postgresVariables.port,
      field(
        postgresVariables.port,
        () => valueOf(environment, "POSTGRES_PORT") ?? "5432",
      ),
    ),
    database: field(postgresVariables.database, () => "postgres"),
    user: field(
      postgresVariables.user,
      () => valueOf(environment, "POSTGRES_USER") ?? "postgres",
    ),
    auth,
    tlsCaPath,
    schema: assertSchemaName(
      valueOf(environment, postgresVariables.schema) ?? defaultPostgresSchema,
    ),
  };
};

export const postgresConnectionTimeoutMs = 10_000;
/**
 * Bounds a query on a connection that died without a reset; otherwise the
 * client stays checked out and `pool.end()` never resolves.
 */
export const postgresQueryTimeoutMs = 30_000;

export type PostgresConnectionOptions = {
  readonly readTlsCa?: (path: string) => string;
  readonly signerFactory?: (
    config: Required<
      Pick<SignerConfig, "hostname" | "port" | "region" | "username">
    >,
  ) => Pick<Signer, "getAuthToken">;
};

const errorCode = (error: unknown): string | undefined =>
  typeof error === "object" &&
  error !== null &&
  "code" in error &&
  typeof error.code === "string"
    ? error.code
    : undefined;

const readTlsCaFile = (path: string): string => {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    // The code (ENOENT, EACCES, EISDIR) is enough to act on; the path stays
    // out of the message and out of the logs.
    throw new Error(
      `Unable to read ${postgresVariables.tlsCaPath} (${errorCode(error) ?? "unknown"}).`,
      { cause: error },
    );
  }
};

/**
 * The `pg` pool configuration for `config`: CA-verified TLS when a CA is
 * configured, and with IAM authentication a password callback `pg` calls for
 * each new connection, so every connection gets a freshly signed token.
 */
export const createPostgresPoolConfig = (
  config: PostgresConfig,
  options: PostgresConnectionOptions = {},
): PoolConfig => {
  const common: PoolConfig = {
    application_name: "hash-agent",
    connectionTimeoutMillis: postgresConnectionTimeoutMs,
    query_timeout: postgresQueryTimeoutMs,
    statement_timeout: postgresQueryTimeoutMs,
    host: config.host,
    port: config.port,
    database: config.database,
    user: config.user,
    ...(config.tlsCaPath === undefined
      ? {}
      : {
          ssl: {
            ca: (options.readTlsCa ?? readTlsCaFile)(config.tlsCaPath),
            rejectUnauthorized: true,
          },
        }),
  };

  if (config.auth.mode === "password") {
    return { ...common, password: config.auth.password };
  }

  const signer = (
    options.signerFactory ?? ((signerConfig) => new Signer(signerConfig))
  )({
    hostname: config.host,
    port: config.port,
    region: config.auth.region,
    username: config.user,
  });
  return { ...common, password: async () => signer.getAuthToken() };
};
