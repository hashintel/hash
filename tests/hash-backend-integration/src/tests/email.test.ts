import "./load-test-env";
import { it } from "vitest";

import { getAwsRegion } from "@local/hash-backend-utils/aws-config";
import { AwsSesEmailTransporter } from "@local/hash-backend-utils/email";
import { getRequiredEnv } from "@local/hash-backend-utils/environment";

it("can send an email", async ({ skip }) => {
  if (process.env.HASH_DEV_INTEGRATION_EMAIL === undefined) {
    skip();
    return;
  }

  const to = process.env.HASH_DEV_INTEGRATION_EMAIL;

  const emailTransporter = new AwsSesEmailTransporter({
    from: `${getRequiredEnv("SYSTEM_EMAIL_SENDER_NAME")} <${getRequiredEnv(
      "SYSTEM_EMAIL_ADDRESS",
    )}>`,
    region: getAwsRegion(),
    subjectPrefix: "[INTEGRATION TESTS] ",
  });
  await emailTransporter.sendMail({
    to,
    subject: "HASH 'can send email' integration test",
    html: `time: ${new Date().toISOString()}`,
  });
});
