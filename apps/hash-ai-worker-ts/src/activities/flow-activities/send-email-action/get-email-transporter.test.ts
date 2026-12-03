import { afterEach, describe, expect, it, vi } from "vitest";

const createEmailTransporter = vi.hoisted(() => vi.fn());

vi.mock("@local/hash-backend-utils/email", () => ({ createEmailTransporter }));
vi.mock("../../../shared/logger.js", () => ({ logger: {} }));

const transporter = { sendMail: vi.fn() };

/** The transporter of a worker started with these settings: the worker creates it once. */
const getEmailTransporterWith = async (
  env: Record<string, string | undefined>,
) => {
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

  /* Without a sender of its own, the shared transporter would send flow emails from the API's system address. */
  it.each([undefined, ""])(
    "has no transporter in a deployment that sends when its sender is %j",
    async (sender) => {
      await expect(
        getEmailTransporterWith({
          HASH_EMAIL_TRANSPORTER: "aws",
          NODE_ENV: "production",
          HASH_FLOW_EMAIL_SENDER: sender,
        }),
      ).resolves.toBeNull();

      expect(createEmailTransporter).not.toHaveBeenCalled();
    },
  );

  it("sends from the address HASH_FLOW_EMAIL_SENDER names", async () => {
    await expect(
      getEmailTransporterWith({
        HASH_EMAIL_TRANSPORTER: "aws",
        NODE_ENV: "production",
        HASH_FLOW_EMAIL_SENDER: "flows@example.com",
      }),
    ).resolves.toBe(transporter);

    expect(createEmailTransporter).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ from: "flows@example.com" }),
    );
  });

  it("uses the dummy transporter in development without a sender", async () => {
    await expect(
      getEmailTransporterWith({
        HASH_EMAIL_TRANSPORTER: "dummy",
        NODE_ENV: "development",
        HASH_FLOW_EMAIL_SENDER: undefined,
      }),
    ).resolves.toBe(transporter);
  });
});
