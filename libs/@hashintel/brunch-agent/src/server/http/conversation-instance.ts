/**
 * A conversation's instance ID on a server: the SHA-256 of its identity
 * (`identityPayload`: the actor key's UTF-8 bytes, one NUL byte, then the
 * conversation ID's), as `flueConversationIdWeb` computes it in a browser,
 * and the constant-time check that a request names its own instance.
 */
import { createHash, timingSafeEqual } from "node:crypto";

// The runtime value comes through the package's root entry, which a host
// loads once; the type from its own module, so the built declarations don't
// reach the root entry's sources.
import { identityPayload } from "@hashintel/brunch-agent";

import type { ConversationIdentity } from "../../contracts/conversation/identity";

export type { ConversationIdentity };

/** The instance ID of `identity`'s conversation, as lowercase hex. */
export const conversationInstanceId = (
  identity: ConversationIdentity,
): string =>
  createHash("sha256").update(identityPayload(identity)).digest("hex");

/** Whether `instanceId` is the instance of `identity`'s conversation, compared in constant time. */
export const ownsConversationInstance = (
  identity: ConversationIdentity,
  instanceId: string,
): boolean => {
  const expected = Buffer.from(conversationInstanceId(identity));
  const presented = Buffer.from(instanceId);
  return (
    expected.length === presented.length && timingSafeEqual(expected, presented)
  );
};
