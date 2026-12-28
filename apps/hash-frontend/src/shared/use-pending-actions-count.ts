import { useDraftEntitiesCount } from "./draft-entities-count-context";
import { useInvites } from "./invites-context";
import { useOpenInputRequestsCount } from "./open-input-requests-count-context";

export const usePendingActionsCount = () => {
  const { count: drafts } = useDraftEntitiesCount();
  const { count: approvals } = useOpenInputRequestsCount();
  const { pendingInvites } = useInvites();

  return (drafts ?? 0) + (approvals ?? 0) + pendingInvites.length;
};
