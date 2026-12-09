import { createHash, randomUUID } from "node:crypto";

import { getRequiredEnv } from "@local/hash-backend-utils/environment";
import { createRedisClient } from "@local/hash-backend-utils/redis";

import { logger } from "../../../shared/logger.js";

import type { UserId, WebId } from "@blockprotocol/type-system";

/** Check every budget before recording the send in any of them. Redis serializes the whole script across workers. */
const reserve = `
local time = redis.call('TIME')
local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
local window = 3600000
for i, key in ipairs(KEYS) do
  redis.call('ZREMRANGEBYSCORE', key, '-inf', now - window)
  if redis.call('ZCARD', key) >= tonumber(ARGV[i + 1]) then return 0 end
end
for _, key in ipairs(KEYS) do
  redis.call('ZADD', key, now, ARGV[1])
  redis.call('PEXPIRE', key, window)
end
return 1
`;

const reservationTimeoutMs = 5_000;

export const reserveEmailSend = async ({
  actorId,
  webId,
  to,
}: {
  actorId: UserId;
  webId: WebId;
  to: string;
}): Promise<boolean> => {
  const host = getRequiredEnv("HASH_REDIS_HOST");
  const port = getRequiredEnv("HASH_REDIS_PORT");
  const protocol =
    process.env.HASH_REDIS_ENCRYPTED_TRANSIT === "true" ? "rediss" : "redis";
  const client = createRedisClient({
    url: `${protocol}://${host}:${port}`,
    logger: {
      debug: logger.debug,
      error: (entry: unknown) => {
        const errorMessage =
          typeof entry === "object" &&
          entry !== null &&
          "errorMessage" in entry &&
          typeof entry.errorMessage === "string"
            ? entry.errorMessage
            : undefined;
        const errorName = errorMessage?.split(":")[0];
        return logger.error("Flow email Redis connection failed", {
          ...(errorName ? { errorName } : {}),
        });
      },
    },
    socket: { connectTimeout: reservationTimeoutMs, reconnectStrategy: false },
  });
  const recipient = createHash("sha256").update(to.toLowerCase()).digest("hex");
  const budgets = [
    { key: `{flow-email}:actor:${actorId}`, limit: 60 },
    { key: `{flow-email}:web:${webId}`, limit: 200 },
    { key: `{flow-email}:recipient:${recipient}`, limit: 10 },
  ];

  let timeout: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timeout = setTimeout(
      () => reject(new Error("Flow email reservation timed out")),
      reservationTimeoutMs,
    );
  });

  try {
    const result = await Promise.race([
      deadline,
      client.connect().then(() =>
        client.eval(reserve, {
          keys: budgets.map(({ key }) => key),
          arguments: [
            randomUUID(),
            ...budgets.map(({ limit }) => String(limit)),
          ],
        }),
      ),
    ]);
    return result === 1;
  } finally {
    clearTimeout(timeout);
    if (client.isOpen) {
      client.destroy();
    }
  }
};
