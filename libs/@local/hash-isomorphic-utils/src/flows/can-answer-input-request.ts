import type { ExternalInputRequestSignal } from "./types.js";
import type { ActorEntityUuid } from "@blockprotocol/type-system";

/**
 * Whether the account can answer the request: one with assignees takes answers only from them, and one without from
 * anyone who can see the run, except a decision, which then takes none.
 *
 * The API refuses an answer from anyone else, the workflow and the run's events take a decision only from them (see
 * `getAcceptedDecision`), and the run view offers only them the form, so all of them decide with this.
 */
export const canAnswerInputRequest = (
  { type, assignees }: Pick<ExternalInputRequestSignal, "type" | "assignees">,
  accountId: ActorEntityUuid,
): boolean => (assignees ? assignees.includes(accountId) : type !== "decision");
