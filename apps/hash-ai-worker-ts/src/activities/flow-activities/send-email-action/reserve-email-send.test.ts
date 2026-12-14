import { randomUUID } from "node:crypto";

import { describe, expect, it } from "vitest";

import { reserveEmailSend } from "./reserve-email-send.js";

import type { UserId, WebId } from "@blockprotocol/type-system";

const actor = () => randomUUID() as UserId;
const web = () => randomUUID() as WebId;
const recipient = () => `${randomUUID()}@example.com`;

// These tests exercise atomic reservations over independent connections to a real Redis server.
describe.skipIf(!process.env.HASH_TEST_EMAIL_LIMITS)(
  "flow email budgets",
  () => {
    it("shares the recipient limit across actors, webs and address casing", async () => {
      const to = recipient();
      const results = await Promise.all(
        Array.from({ length: 20 }, (_, index) =>
          reserveEmailSend({
            actorId: actor(),
            webId: web(),
            to: index % 2 ? to : to.toUpperCase(),
          }),
        ),
      );
      expect(results.filter(Boolean)).toHaveLength(10);
    });

    it("shares the actor limit across webs and recipients", async () => {
      const actorId = actor();
      const results = await Promise.all(
        Array.from({ length: 65 }, () =>
          reserveEmailSend({ actorId, webId: web(), to: recipient() }),
        ),
      );
      expect(results.filter(Boolean)).toHaveLength(60);
    });

    it("shares the web limit across actors and leaves other budgets intact on rejection", async () => {
      const webId = web();
      for (let batch = 0; batch < 10; batch++) {
        const results = await Promise.all(
          Array.from({ length: 20 }, () =>
            reserveEmailSend({ actorId: actor(), webId, to: recipient() }),
          ),
        );
        expect(results.every(Boolean)).toBe(true);
      }
      const to = recipient();
      const actorId = actor();
      expect(await reserveEmailSend({ actorId, webId, to })).toBe(false);
      const results = await Promise.all(
        Array.from({ length: 10 }, () =>
          reserveEmailSend({ actorId, webId: web(), to }),
        ),
      );
      expect(results.every(Boolean)).toBe(true);
    });
  },
);
