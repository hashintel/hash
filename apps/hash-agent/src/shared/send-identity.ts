/**
 * What a stored send is known by: the entry kind and request ID it is admitted under. Admission writes them; the agent
 * and the public conversation find sends by them.
 */

/** The entry kind a send is placed as; its data holds the client delivery key, its user message the text. */
export const userInputEntryKind = "hash-agent.user";

/** The request ID namespace of sends, so a client's key never collides with another request ID domain. */
export const submitRequestId = (clientDeliveryKey: string) =>
  `hash-agent.submit:${clientDeliveryKey}`;
