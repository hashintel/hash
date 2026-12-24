import type * as BrunchUi from "@hashintel/brunch-agent/ui";
import type { ReactNode } from "react";

/**
 * A `BrunchProvider` for tests that records what the app gives Brunch: it
 * calls `useSession` in a child mounted while there is a session, so the
 * hook's effects see the session mount and unmount. When Brunch is shown is
 * the real provider's rule, pinned by its own tests in
 * `libs/@hashintel/brunch-agent/src/client/ui/panel/brunch-provider.test.tsx`.
 */
export const brunchProviderStandIn = ({
  useSession,
}: {
  useSession: (session: BrunchUi.BrunchProviderSession) => void;
}) => {
  const Session = ({
    session,
  }: {
    session: BrunchUi.BrunchProviderSession;
  }) => {
    useSession(session);
    return null;
  };

  const BrunchProvider = ({
    session,
    children,
  }: {
    session: BrunchUi.BrunchProviderSession | null;
    children: ReactNode;
  }) => (
    <>
      {session === null ? null : <Session session={session} />}
      {children}
    </>
  );

  return BrunchProvider;
};
