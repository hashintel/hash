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
  if redis.call('ZCARD', key) >= tonumber(ARGV[i]) then return 0 end
end
for _, key in ipairs(KEYS) do
  redis.call('ZADD', key, now, ARGV[4])
  redis.call('PEXPIRE', key, window)
end
return 1
`;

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
    logger,
    socket: { connectTimeout: 5000, reconnectStrategy: false },
    commandOptions: { timeout: 5000 },
  });
  const recipient = createHash("sha256").update(to.toLowerCase()).digest("hex");
  try {
    await client.connect();
    const result = await client.eval(reserve, {
      keys: [
        `{flow-email}:actor:${actorId}`,
        `{flow-email}:web:${webId}`,
        `{flow-email}:recipient:${recipient}`,
      ],
      arguments: ["60", "200", "10", randomUUID()],
    });
    return result === 1;
  } finally {
    if (client.isOpen) {
      client.destroy();
    }
  }
};
