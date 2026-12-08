/**
 * A conversation's instance ID on the server: the SHA-256 of its identity
 * (`identityPayload`), as `flueConversationIdWeb` computes it in a browser,
 * and the constant-time check that a request names its own instance.
 */
import { createHash, timingSafeEqual } from "node:crypto";

import {
  type ConversationIdentity,
  identityPayload,
} from "../../conversation-identity.js";

/** The instance ID of `identity`'s conversation. */
export const flueConversationId = (identity: ConversationIdentity): string =>
  createHash("sha256").update(identityPayload(identity)).digest("hex");

/** Whether `instanceId` is the instance of `identity`'s conversation, compared in constant time. */
export const ownsFlueInstance = (
  identity: ConversationIdentity,
  instanceId: string,
): boolean => {
  const expected = Buffer.from(flueConversationId(identity));
  const presented = Buffer.from(instanceId);
  return (
    expected.length === presented.length && timingSafeEqual(expected, presented)
  );
};
