import { expect, it, vi } from "vitest";

import {
  createEmailTransporter as createSendingEmailTransporter,
  EmailSendError,
} from "@local/hash-backend-utils/email";

import { logger } from "../logger";
import { createEmailTransporter } from "./create-email-transporter";

vi.mock("@local/hash-backend-utils/email", async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createEmailTransporter: vi.fn(),
}));
vi.mock("../logger", () => ({ logger: { error: vi.fn(), info: vi.fn() } }));

/* Invitations and mentions send an email as part of a request, which a failed send mustn't fail. */
it("logs a failed send, with the provider's error, rather than rejecting", async () => {
  const providerError = new Error("Email address is not verified.");

  vi.mocked(createSendingEmailTransporter).mockReturnValue({
    sendMail: () =>
      Promise.reject(new EmailSendError("rejected", providerError)),
  });

  await expect(
    createEmailTransporter().sendMail({
      to: "ada@example.com",
      subject: "You've been invited",
      html: "<p>Hi</p>",
    }),
  ).resolves.toBeUndefined();

  expect(logger.error).toHaveBeenCalledExactlyOnceWith("Error sending email", {
    error: providerError,
    outcome: "rejected",
  });
});

it("resolves when no transporter is configured", async () => {
  vi.mocked(createSendingEmailTransporter).mockReturnValue(null);

  await expect(
    createEmailTransporter().sendMail({
      to: "ada@example.com",
      subject: "You've been invited",
      html: "<p>Hi</p>",
    }),
  ).resolves.toBeUndefined();
});
