import { useActors } from "../../../../../../../../shared/use-actors";
import { useAuthenticatedUser } from "../../../../../../../shared/auth-info-context";

import type { ActorEntityUuid } from "@blockprotocol/type-system";

/** The names of the people with the accounts, "you" for the viewer's. */
export const useNames = (accountIds: ActorEntityUuid[]) => {
  const { authenticatedUser } = useAuthenticatedUser();
  const { actors } = useActors({ accountIds });

  return (accountId: ActorEntityUuid) =>
    accountId === authenticatedUser.accountId
      ? "you"
      : (actors?.find((actor) => actor.accountId === accountId)?.displayName ??
        "someone");
};
