import { afterEach, expect, it, vi } from "vitest";

import { reserveEmailSend } from "./reserve-email-send.js";

import type { UserId, WebId } from "@blockprotocol/type-system";

const client = vi.hoisted(() => ({
  connect: vi.fn(),
  eval: vi.fn(),
  destroy: vi.fn(),
  isOpen: true,
}));

vi.mock("@local/hash-backend-utils/redis", () => ({
  createRedisClient: () => client,
}));

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.resetAllMocks();
});

it.each(["connect", "eval"] as const)(
  "closes the client when %s is still pending at the reservation deadline",
  async (operation) => {
    vi.useFakeTimers();
    vi.stubEnv("HASH_REDIS_HOST", "127.0.0.1");
    vi.stubEnv("HASH_REDIS_PORT", "6379");
    client.connect.mockResolvedValue(undefined);
    client.eval.mockResolvedValue(1);
    client[operation].mockReturnValue(new Promise(() => {}));

    const outcome = reserveEmailSend({
      actorId: "actor" as UserId,
      webId: "web" as WebId,
      to: "ada@example.com",
    }).catch((error: unknown) => error);

    await vi.advanceTimersByTimeAsync(5_000);

    await expect(outcome).resolves.toEqual(
      new Error("Flow email reservation timed out"),
    );
    expect(client[operation]).toHaveBeenCalledOnce();
    expect(client.destroy).toHaveBeenCalledOnce();
  },
);
