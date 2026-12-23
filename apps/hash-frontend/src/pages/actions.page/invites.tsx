import { useMutation } from "@apollo/client";
import { format } from "date-fns";
import { useState } from "react";

import { Banner, Button } from "@hashintel/ds-components";
import { css } from "@hashintel/ds-helpers/css";

import {
  acceptOrgInvitationMutation,
  declineOrgInvitationMutation,
} from "../../graphql/queries/knowledge/org.queries";
import { useInvites } from "../../shared/invites-context";
import { Link } from "../../shared/ui/link";
import { useAuthenticatedUser } from "../shared/auth-info-context";
import { ActionList, ActionRow, ActionSection } from "./action-section";

import type {
  AcceptOrgInvitationMutation,
  AcceptOrgInvitationMutationVariables,
  DeclineOrgInvitationMutation,
  DeclineOrgInvitationMutationVariables,
  PendingOrgInvitation,
} from "../../graphql/api-types.gen";

const content = css({
  display: "flex",
  flexWrap: "wrap",
  alignItems: "center",
  justifyContent: "space-between",
  gap: "3",
});
const details = css({
  display: "flex",
  flexDirection: "column",
  gap: "1",
  overflowWrap: "anywhere",
  textStyle: "sm",
  color: "fg.muted",
  "& a:hover": { color: "blue.fg.link" },
});
const title = css({
  textStyle: "lg",
  color: "fg.heading",
  fontWeight: "semibold",
});
const buttons = css({ display: "flex", gap: "2" });
const errorText = css({ textStyle: "sm", color: "status.error.fg.body" });

const InviteRow = ({ invite }: { invite: PendingOrgInvitation }) => {
  const { org, invitedBy, invitationEntityId, expiresAt } = invite;
  const { refetch } = useInvites();
  const { refetch: refetchUser } = useAuthenticatedUser();
  const [accept] = useMutation<
    AcceptOrgInvitationMutation,
    AcceptOrgInvitationMutationVariables
  >(acceptOrgInvitationMutation);
  const [decline] = useMutation<
    DeclineOrgInvitationMutation,
    DeclineOrgInvitationMutationVariables
  >(declineOrgInvitationMutation);
  const [pending, setPending] = useState<"accept" | "decline">();
  const [error, setError] = useState<string>();

  const respond = async (choice: "accept" | "decline") => {
    setPending(choice);
    setError(undefined);
    const variables = { orgInvitationEntityId: invitationEntityId };
    try {
      if (choice === "accept") {
        const { data } = await accept({ variables });
        const result = data?.acceptOrgInvitation;
        if (result?.accepted || result?.alreadyAMember) {
          void refetchUser();
        } else if (result?.expired || result?.notForUser) {
          setError("This invite is no longer available.");
        } else {
          setError("Couldn't accept this invite. Try again.");
          return;
        }
      } else {
        const { data } = await decline({ variables });
        if (!data?.declineOrgInvitation) {
          setError("Couldn't decline this invite. Try again.");
          return;
        }
      }
      await refetch();
    } catch {
      setError("Couldn't update this invite. Try again.");
    } finally {
      setPending(undefined);
    }
  };

  return (
    <ActionRow>
      <div className={content}>
        <div className={details}>
          <div className={title}>
            Join{" "}
            <Link noLinkStyle href={`/@${org.shortname}`}>
              {org.displayName}
            </Link>
          </div>
          <div>
            Invited by{" "}
            <Link noLinkStyle href={`/@${invitedBy.shortname}`}>
              {invitedBy.displayName}
            </Link>
            {" · "}Expires{" "}
            <time dateTime={expiresAt}>
              {format(new Date(expiresAt), "MMM d, yyyy")}
            </time>
          </div>
        </div>
        <div
          className={buttons}
          role="group"
          aria-label={`Invitation to join ${org.displayName}`}
        >
          <Button
            size="sm"
            variant="subtle"
            disabled={!!pending}
            loading={pending === "decline"}
            onClick={() => {
              void respond("decline");
            }}
          >
            Decline
          </Button>
          <Button
            size="sm"
            disabled={!!pending}
            loading={pending === "accept"}
            onClick={() => {
              void respond("accept");
            }}
          >
            Accept
          </Button>
        </div>
      </div>
      {error && (
        <span role="alert" className={errorText}>
          {error}
        </span>
      )}
    </ActionRow>
  );
};

export const Invites = () => {
  const { pendingInvites, error, loading, refetch } = useInvites();

  if (!error && !pendingInvites.length) {
    return null;
  }

  return (
    <ActionSection title="Invites" count={pendingInvites.length || undefined}>
      {error && (
        <Banner tone="error" role="status">
          <Banner.Title as="h3">Couldn't load invites</Banner.Title>
          <Banner.Actions>
            <Banner.ActionButton
              loading={loading}
              onClick={() => {
                void refetch().catch(() => undefined);
              }}
            >
              Try again
            </Banner.ActionButton>
          </Banner.Actions>
        </Banner>
      )}
      {pendingInvites.length > 0 && (
        <ActionList>
          {pendingInvites.map((invite) => (
            <InviteRow key={invite.invitationEntityId} invite={invite} />
          ))}
        </ActionList>
      )}
    </ActionSection>
  );
};
