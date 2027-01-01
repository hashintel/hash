import { defineDoc } from "@earendil-works/pi-durable";

/**
 * Whose a conversation is: the HASH actor whose session created it and the target web its creating request named
 * (`x-hash-web-id`), written once, in the commit that creates the conversation. The web is the caller's choice, not
 * evidence of membership. `null` in a conversation created without HASH's entry, which admits nobody to it.
 */
export const ConversationActorDoc = defineDoc<{
  actorKey: string | null;
  webId: string | null;
}>({
  kind: "hash-agent.actor",
  version: 1,
  scope: "conversation",
  history: "latest",
  // A fork belongs to the same actor and web.
  fork: "current",
  initial: () => ({ actorKey: null, webId: null }),
  checkpointWhen: () => false,
});
