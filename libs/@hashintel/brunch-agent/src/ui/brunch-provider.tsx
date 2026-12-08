import {
  memo,
  useCallback,
  useInsertionEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";

import { BrunchAssistantContext } from "./editor-api-plugin";
import {
  useBrunchAssistant,
  type BrunchAssistant,
} from "./use-brunch-assistant";

/**
 * What an app passes Brunch for one session: `useBrunchAssistant`'s input
 * without `selected`, which the provider decides from the editor.
 */
export type BrunchProviderSession = Omit<
  Parameters<typeof useBrunchAssistant>[0],
  "selected"
>;

/** What an app reads from Brunch while it renders the editor. */
export interface BrunchProviderState {
  /** The editor shows Brunch's assistant on the session's open document. */
  readonly shown: boolean;
  /**
   * Whether the server offers Voice: `undefined` while checking, `null` when it
   * does not, Brunch is not shown, or there is no session.
   */
  readonly openAIVoiceConfig: BrunchAssistant["openAIVoiceConfig"];
}

const noAssistant: BrunchAssistant = {
  assistant: null,
  openAIVoiceConfig: undefined,
};

/**
 * What the provider tells sessions apart by: the open document, the actor,
 * the actor header and the endpoint. The session's client also depends on the
 * conversation its hook binds, which the provider can't see, so a change of
 * conversation alone keeps the key and its first commit still has the
 * previous conversation's assistant.
 */
const sessionKeyOf = (
  session: Pick<
    BrunchProviderSession,
    "openDocument" | "actorKey" | "legacyActorHeader" | "chatEndpoint"
  >,
): string =>
  JSON.stringify([
    session.openDocument?.documentId ?? null,
    session.actorKey,
    session.legacyActorHeader ?? false,
    session.chatEndpoint,
  ]);

/** What a session handed the provider, with the session it was run for. */
interface BrunchPublished extends BrunchAssistant {
  readonly sessionKey: string;
}

/**
 * Runs Brunch's assistant for one session and hands what it returns to the
 * provider. Memoised: its props come from the app's render, so the provider's
 * own update on each hand-over does not render it again.
 */
const BrunchSession = memo(
  ({
    onChange,
    ...input
  }: Parameters<typeof useBrunchAssistant>[0] & {
    onChange: (published: BrunchPublished | null) => void;
  }) => {
    const { assistant, openAIVoiceConfig } = useBrunchAssistant(input);
    const sessionKey = sessionKeyOf(input);
    useLayoutEffect(() => {
      onChange({ sessionKey, assistant, openAIVoiceConfig });
    }, [sessionKey, assistant, openAIVoiceConfig, onChange]);
    useLayoutEffect(() => () => onChange(null), [onChange]);
    return null;
  },
);

/** Where Brunch's panel content says it is mounted. */
interface BrunchShownOn {
  /** The editor handle the content shows Brunch on. */
  readonly handleId: string;
  /**
   * The document of the last session whose editor the content was seen on,
   * kept when the handle changes or the session goes; `null` until the
   * content is seen on a session's editor.
   */
  readonly documentId: string | null;
}

/**
 * Brunch in an app: provides `BrunchAssistantContext` to the `brunchPlugin`
 * the app lists in `<Petrinaut>`'s `plugins`, and runs the session while
 * there is one. Render the editor as `children`, which stay mounted whether
 * or not `session` is `null`.
 */
export const BrunchProvider = ({
  session,
  children,
}: {
  /** Brunch's session, or `null` while the app offers no Brunch. */
  session: BrunchProviderSession | null;
  children: ReactNode | ((state: BrunchProviderState) => ReactNode);
}) => {
  const documentId = session?.openDocument?.documentId ?? null;
  const handleId = session?.openDocument?.editor?.handle.id ?? null;
  // Read by `show` when the content mounts, which happens in a layout effect
  // that runs before this component's own; an insertion effect runs first.
  const openOnRef = useRef({ documentId, handleId });
  useInsertionEffect(() => {
    openOnRef.current = { documentId, handleId };
  }, [documentId, handleId]);

  const [shownOn, setShownOn] = useState<BrunchShownOn | null>(null);
  const show = useCallback((contentHandleId: string) => {
    const openOn = openOnRef.current;
    setShownOn({
      handleId: contentHandleId,
      documentId:
        openOn.handleId === contentHandleId ? openOn.documentId : null,
    });
    return () =>
      setShownOn((current) =>
        current?.handleId === contentHandleId ? null : current,
      );
  }, []);
  // Content on the session's editor belongs to the session's document, even
  // when it mounted before the session or for another document on that handle.
  if (
    shownOn !== null &&
    handleId !== null &&
    shownOn.handleId === handleId &&
    shownOn.documentId !== documentId
  ) {
    setShownOn({ handleId, documentId });
  }
  // Brunch is shown for the document the content belongs to, not for the
  // editor handle: a version load replaces the handle but keeps the document,
  // and its new content marks itself shown only after that render, so keying
  // on the handle would drop `selected` for a render and rebuild the session,
  // losing the turn in progress.
  const shown =
    shownOn !== null &&
    documentId !== null &&
    shownOn.documentId === documentId;

  const [published, setPublished] = useState<BrunchPublished | null>(null);
  // A publication counts only while its key matches the session's: a session
  // with a new key publishes only in a layout effect after its first commit.
  const { assistant, openAIVoiceConfig } =
    session !== null && published?.sessionKey === sessionKeyOf(session)
      ? published
      : noAssistant;
  const host = useMemo(() => ({ assistant, show }), [assistant, show]);

  return (
    <BrunchAssistantContext value={host}>
      {session === null ? null : (
        <BrunchSession {...session} selected={shown} onChange={setPublished} />
      )}
      {typeof children === "function"
        ? children({
            shown,
            openAIVoiceConfig: session === null ? null : openAIVoiceConfig,
          })
        : children}
    </BrunchAssistantContext>
  );
};
