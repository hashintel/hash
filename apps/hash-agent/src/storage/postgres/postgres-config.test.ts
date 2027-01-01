import { describe, expect, test, vi } from "vitest";

import {
  createPostgresPoolConfig,
  loadPostgresConfig,
  type PostgresConfig,
  type PostgresConnectionOptions,
  postgresConnectionTimeoutMs,
  postgresQueryTimeoutMs,
} from "./postgres-config.ts";

const deployed = {
  NODE_ENV: "production",
  HASH_AGENT_POSTGRES_HOST: "hash-agent.example.rds.amazonaws.com",
  HASH_AGENT_POSTGRES_PORT: "5432",
  HASH_AGENT_POSTGRES_DATABASE: "hash_agent",
  HASH_AGENT_POSTGRES_USER: "hash_agent_runtime",
  HASH_AGENT_POSTGRES_TLS_CA_PATH: "/run/config/rds-ca.pem",
} as const;

describe("loadPostgresConfig", () => {
  test("locally falls back to the compose Postgres without TLS", () => {
    expect(loadPostgresConfig({})).toEqual({
      host: "localhost",
      port: 5432,
      database: "postgres",
      user: "postgres",
      auth: { mode: "password", password: "postgres" },
      tlsCaPath: undefined,
      schema: "hash_agent",
    } satisfies PostgresConfig);

    expect(
      loadPostgresConfig({
        POSTGRES_PORT: "15432",
        POSTGRES_USER: "compose",
        POSTGRES_PASSWORD: "secret",
        HASH_AGENT_POSTGRES_DATABASE: "scratch",
        HASH_AGENT_POSTGRES_SCHEMA: "hash_agent_scratch",
      }),
    ).toMatchObject({
      port: 15432,
      user: "compose",
      database: "scratch",
      auth: { mode: "password", password: "secret" },
      schema: "hash_agent_scratch",
    });
  });

  test("deployed requires every connection field and a CA", () => {
    expect(() => loadPostgresConfig({ NODE_ENV: "production" })).toThrow(
      "HASH_AGENT_POSTGRES_AUTH_MODE",
    );
    const { HASH_AGENT_POSTGRES_TLS_CA_PATH: _, ...withoutCa } = deployed;
    expect(() =>
      loadPostgresConfig({
        ...withoutCa,
        HASH_AGENT_POSTGRES_AUTH_MODE: "password",
        HASH_AGENT_POSTGRES_PASSWORD: "secret",
      }),
    ).toThrow("HASH_AGENT_POSTGRES_TLS_CA_PATH");
    const { HASH_AGENT_POSTGRES_HOST: __, ...withoutHost } = deployed;
    expect(() =>
      loadPostgresConfig({
        ...withoutHost,
        HASH_AGENT_POSTGRES_AUTH_MODE: "password",
        HASH_AGENT_POSTGRES_PASSWORD: "secret",
        // Compose's own variables never stand in for a deployed field.
        POSTGRES_PASSWORD: "postgres",
      }),
    ).toThrow("HASH_AGENT_POSTGRES_HOST");
  });

  test("reads deployed password and IAM authentication", () => {
    expect(
      loadPostgresConfig({
        ...deployed,
        HASH_AGENT_POSTGRES_AUTH_MODE: "password",
        HASH_AGENT_POSTGRES_PASSWORD: "secret",
      }),
    ).toEqual({
      host: deployed.HASH_AGENT_POSTGRES_HOST,
      port: 5432,
      database: "hash_agent",
      user: "hash_agent_runtime",
      auth: { mode: "password", password: "secret" },
      tlsCaPath: "/run/config/rds-ca.pem",
      schema: "hash_agent",
    } satisfies PostgresConfig);

    expect(
      loadPostgresConfig({
        ...deployed,
        HASH_AGENT_POSTGRES_AUTH_MODE: "iam",
        HASH_AGENT_POSTGRES_AWS_REGION: "us-east-1",
      }).auth,
    ).toEqual({ mode: "iam", region: "us-east-1" });
  });

  test("keeps a password exactly as given, surrounding whitespace included", () => {
    const padded = "  pass word\t";
    const blank = "   ";
    const passwordOf = (environment: NodeJS.ProcessEnv) => {
      const { auth } = loadPostgresConfig(environment);
      return auth.mode === "password" ? auth.password : undefined;
    };

    // Deployed, locally, and through compose's own variable.
    expect(
      passwordOf({
        ...deployed,
        HASH_AGENT_POSTGRES_AUTH_MODE: "password",
        HASH_AGENT_POSTGRES_PASSWORD: padded,
      }) === padded,
    ).toBe(true);
    expect(
      passwordOf({ HASH_AGENT_POSTGRES_PASSWORD: padded }) === padded,
    ).toBe(true);
    expect(passwordOf({ POSTGRES_PASSWORD: padded }) === padded).toBe(true);

    // A password of only whitespace is still a password, not an absent one.
    expect(
      passwordOf({
        ...deployed,
        HASH_AGENT_POSTGRES_AUTH_MODE: "password",
        HASH_AGENT_POSTGRES_PASSWORD: blank,
      }) === blank,
    ).toBe(true);
    expect(
      passwordOf({
        HASH_AGENT_POSTGRES_PASSWORD: blank,
        POSTGRES_PASSWORD: "compose",
      }) === blank,
    ).toBe(true);
    expect(passwordOf({ POSTGRES_PASSWORD: blank }) === blank).toBe(true);

    // An empty one is absent: the local fallbacks apply, and deployed it is missing.
    expect(
      passwordOf({
        HASH_AGENT_POSTGRES_PASSWORD: "",
        POSTGRES_PASSWORD: "compose",
      }) === "compose",
    ).toBe(true);
    expect(passwordOf({ POSTGRES_PASSWORD: "" }) === "postgres").toBe(true);
    expect(() =>
      loadPostgresConfig({
        ...deployed,
        HASH_AGENT_POSTGRES_AUTH_MODE: "password",
        HASH_AGENT_POSTGRES_PASSWORD: "",
      }),
    ).toThrow("HASH_AGENT_POSTGRES_PASSWORD");
  });

  test("refuses mixed, unknown or incomplete authentication", () => {
    expect(() =>
      loadPostgresConfig({
        ...deployed,
        HASH_AGENT_POSTGRES_AUTH_MODE: "iam",
        HASH_AGENT_POSTGRES_AWS_REGION: "us-east-1",
        HASH_AGENT_POSTGRES_PASSWORD: "secret",
      }),
    ).toThrow("HASH_AGENT_POSTGRES_PASSWORD");
    expect(() =>
      loadPostgresConfig({
        ...deployed,
        HASH_AGENT_POSTGRES_AUTH_MODE: "password",
        HASH_AGENT_POSTGRES_PASSWORD: "secret",
        HASH_AGENT_POSTGRES_AWS_REGION: "us-east-1",
      }),
    ).toThrow("HASH_AGENT_POSTGRES_AWS_REGION");
    expect(() =>
      loadPostgresConfig({ HASH_AGENT_POSTGRES_AUTH_MODE: "trust" }),
    ).toThrow("HASH_AGENT_POSTGRES_AUTH_MODE");
    expect(() =>
      loadPostgresConfig({
        HASH_AGENT_POSTGRES_AUTH_MODE: "iam",
        HASH_AGENT_POSTGRES_AWS_REGION: "us-east-1",
      }),
    ).toThrow("IAM authentication requires HASH_AGENT_POSTGRES_TLS_CA_PATH");
  });

  test("refuses an invalid port or schema name", () => {
    expect(() =>
      loadPostgresConfig({ HASH_AGENT_POSTGRES_PORT: "54x" }),
    ).toThrow("HASH_AGENT_POSTGRES_PORT");
    expect(() =>
      loadPostgresConfig({ HASH_AGENT_POSTGRES_SCHEMA: 'x"; DROP' }),
    ).toThrow("HASH_AGENT_POSTGRES_SCHEMA");
  });
});

describe("createPostgresPoolConfig", () => {
  const common = {
    host: "hash-agent.example.rds.amazonaws.com",
    port: 5432,
    database: "hash_agent",
    user: "hash_agent_runtime",
    tlsCaPath: "/run/config/rds-ca.pem",
    schema: "hash_agent",
  } as const;

  test("verifies TLS against the CA and signs a fresh IAM token for each connection", async () => {
    const getAuthToken = vi
      .fn<() => Promise<string>>()
      .mockResolvedValueOnce("token-one")
      .mockResolvedValueOnce("token-two");
    const signerFactory = vi.fn<
      NonNullable<PostgresConnectionOptions["signerFactory"]>
    >(() => ({ getAuthToken }));

    const poolConfig = createPostgresPoolConfig(
      { ...common, auth: { mode: "iam", region: "us-east-1" } },
      { readTlsCa: () => "test-ca", signerFactory },
    );

    expect(poolConfig).toMatchObject({
      application_name: "hash-agent",
      connectionTimeoutMillis: postgresConnectionTimeoutMs,
      query_timeout: postgresQueryTimeoutMs,
      statement_timeout: postgresQueryTimeoutMs,
      host: common.host,
      port: 5432,
      database: "hash_agent",
      user: "hash_agent_runtime",
      ssl: { ca: "test-ca", rejectUnauthorized: true },
    });
    expect(signerFactory).toHaveBeenCalledWith({
      hostname: common.host,
      port: 5432,
      region: "us-east-1",
      username: "hash_agent_runtime",
    });
    expect(typeof poolConfig.password).toBe("function");
    const password = poolConfig.password as () => Promise<string>;
    await expect(password()).resolves.toBe("token-one");
    await expect(password()).resolves.toBe("token-two");
  });

  test("passes a password through without a signer", () => {
    const signerFactory =
      vi.fn<NonNullable<PostgresConnectionOptions["signerFactory"]>>();
    const poolConfig = createPostgresPoolConfig(
      { ...common, auth: { mode: "password", password: "secret" } },
      { readTlsCa: () => "test-ca", signerFactory },
    );
    expect(poolConfig.password).toBe("secret");
    expect(poolConfig.ssl).toEqual({ ca: "test-ca", rejectUnauthorized: true });
    expect(signerFactory).not.toHaveBeenCalled();
  });

  test("connects locally without TLS when no CA is configured", () => {
    const poolConfig = createPostgresPoolConfig({
      ...common,
      tlsCaPath: undefined,
      auth: { mode: "password", password: "postgres" },
    });
    expect(poolConfig.ssl).toBeUndefined();
  });

  test("names the CA variable, never its path, when the CA cannot be read", () => {
    const tlsCaPath = "/private/deployment/secret-ca-path.pem";
    let message = "";
    try {
      createPostgresPoolConfig({
        ...common,
        tlsCaPath,
        auth: { mode: "password", password: "secret" },
      });
    } catch (error) {
      message = String(error);
    }
    expect(message).toContain("HASH_AGENT_POSTGRES_TLS_CA_PATH");
    expect(message).toContain("ENOENT");
    expect(message).not.toContain(tlsCaPath);
  });
});
