type ApprovalKeyFields = {
  flowRunEntityId: string;
  request: { requestId: string; expiresAt?: string };
};

/** A request's own key: request ids are only unique within their run. */
export const getApprovalKey = ({
  flowRunEntityId,
  request,
}: ApprovalKeyFields) => JSON.stringify([flowRunEntityId, request.requestId]);

/** The order the API lists requests in: the soonest to expire first, then those that don't expire, then by key. */
const getSortKey = ({ flowRunEntityId, request }: ApprovalKeyFields) =>
  JSON.stringify([
    request.expiresAt ?? "~",
    flowRunEntityId,
    request.requestId,
  ]);

/**
 * The requests as the API last listed them, with those the viewer is answering or has answered kept in their place
 * after the API stops listing them. A request the API still lists is shown as it lists it now.
 */
export const mergeApprovals = <Approval extends ApprovalKeyFields>(
  listed: Approval[],
  kept: Iterable<Approval>,
): Approval[] => {
  const listedKeys = new Set(listed.map(getApprovalKey));

  return [
    ...listed,
    ...[...kept].filter(
      (approval) => !listedKeys.has(getApprovalKey(approval)),
    ),
  ]
    .map((approval) => ({ approval, sortKey: getSortKey(approval) }))
    .toSorted((left, right) =>
      left.sortKey < right.sortKey ? -1 : left.sortKey > right.sortKey ? 1 : 0,
    )
    .map(({ approval }) => approval);
};
