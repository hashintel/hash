import {
  useCallback,
  useInsertionEffect,
  useMemo,
  useRef,
  useState,
  type Context,
  type ReactNode,
} from "react";

import type * as BrunchUi from "@hashintel/brunch-agent/ui";

type BrunchAssistantInput = Parameters<typeof BrunchUi.useBrunchAssistant>[0];

/**
 * A `BrunchProvider` for tests that mock `@hashintel/brunch-agent/ui` with
 * their own `useBrunchAssistant`, which the real provider can't reach: it
 * calls the library's hook directly. Like the real one, it provides `show`
 * through `context`, runs the hook only while there is a session, and passes
 * it `selected` while content is mounted on the session's open document,
 * recorded when the content mounts, so a load that swaps the handle on the
 * same document keeps it. It hands the editor no assistant. That `selected`
 * rule is the real provider's, which
 * `libs/@hashintel/brunch-agent/src/ui/brunch-provider.test.tsx` pins.
 */
export const brunchProviderStandIn = ({
  context: BrunchAssistantContext,
  useBrunchAssistant,
}: {
  context: Context<BrunchUi.BrunchAssistantHost | null>;
  useBrunchAssistant: (input: BrunchAssistantInput) => unknown;
}) => {
  const Session = ({ input }: { input: BrunchAssistantInput }) => {
    useBrunchAssistant(input);
    return null;
  };

  const BrunchProvider = ({
    session,
    children,
  }: {
    session: BrunchUi.BrunchProviderSession | null;
    children: ReactNode | ((state: BrunchUi.BrunchProviderState) => ReactNode);
  }) => {
    const documentId = session?.openDocument?.documentId ?? null;
    const documentIdRef = useRef(documentId);
    useInsertionEffect(() => {
      documentIdRef.current = documentId;
    }, [documentId]);
    const [shownOn, setShownOn] = useState<{
      handleId: string;
      documentId: string | null;
    } | null>(null);
    const show = useCallback((handleId: string) => {
      setShownOn({ handleId, documentId: documentIdRef.current });
      return () =>
        setShownOn((current) =>
          current?.handleId === handleId ? null : current,
        );
    }, []);
    const shown =
      shownOn !== null &&
      documentId !== null &&
      shownOn.documentId === documentId;
    const host = useMemo(() => ({ assistant: null, show }), [show]);

    return (
      <BrunchAssistantContext value={host}>
        {session === null ? null : (
          <Session input={{ ...session, selected: shown }} />
        )}
        {typeof children === "function"
          ? children({ shown, openAIVoiceConfig: null })
          : children}
      </BrunchAssistantContext>
    );
  };

  return BrunchProvider;
};
