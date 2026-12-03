import { afterEach, describe, expect, it, vi } from "vitest";

const createEmailTransporter = vi.hoisted(() => vi.fn());

vi.mock("@local/hash-backend-utils/email", () => ({ createEmailTransporter }));
vi.mock("../../../shared/logger.js", () => ({ logger: {} }));

const transporter = { sendMail: vi.fn() };

/** The transporter of a worker started with these settings: the worker creates it once. */
const getEmailTransporterWith = async (env: Record<string, string>) => {
  for (const [name, value] of Object.entries(env)) {
    vi.stubEnv(name, value);
  }

  vi.resetModules();
  createEmailTransporter.mockReset().mockReturnValue(transporter);

  const { getEmailTransporter } = await import("./get-email-transporter.js");

  return getEmailTransporter();
};

afterEach(() => {
  vi.unstubAllEnvs();
});

describe("getEmailTransporter", () => {
  /* The dummy transporter sends nothing, so a step in a deployment that used it would report emails as sent. */
  it("has no transporter in a deployment set to the dummy one", async () => {
    await expect(
      getEmailTransporterWith({
        HASH_EMAIL_TRANSPORTER: "dummy",
        NODE_ENV: "production",
      }),
    ).resolves.toBeNull();

    expect(createEmailTransporter).not.toHaveBeenCalled();
  });

  it.each([
    { HASH_EMAIL_TRANSPORTER: "dummy", NODE_ENV: "development" },
    { HASH_EMAIL_TRANSPORTER: "aws", NODE_ENV: "production" },
  ])(
    "sends from ops@hash.ai with the $HASH_EMAIL_TRANSPORTER transporter in $NODE_ENV",
    async (env) => {
      await expect(getEmailTransporterWith(env)).resolves.toBe(transporter);

      expect(createEmailTransporter).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ from: "ops@hash.ai" }),
      );
    },
  );

  it("sends from the address HASH_FLOW_EMAIL_SENDER names", async () => {
    await getEmailTransporterWith({
      HASH_EMAIL_TRANSPORTER: "aws",
      HASH_FLOW_EMAIL_SENDER: "flows@example.com",
    });

    expect(createEmailTransporter).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ from: "flows@example.com" }),
    );
  });
});
