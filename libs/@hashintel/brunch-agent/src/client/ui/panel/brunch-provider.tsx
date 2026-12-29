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
  brunchSessionScopeKeyOf,
  useBrunchAssistant,
  type BrunchAssistant,
  type BrunchSessionAssistant,
  type SessionEditor,
} from "./use-brunch-assistant";

/**
 * What an app passes Brunch for one session: `useBrunchAssistant`'s input
 * without `selected` and `pluginEditor`, which the provider decides from the
 * editor.
 */
export type BrunchProviderSession = Omit<
  Parameters<typeof useBrunchAssistant>[0],
  "selected" | "pluginEditor"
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
 * Runs Brunch's assistant for one session and hands what it returns to the
 * provider. Memoised: its props come from the app's render, so the provider's
 * own update on each hand-over does not render it again.
 */
const BrunchSession = memo(
  ({
    onChange,
    ...input
  }: Parameters<typeof useBrunchAssistant>[0] & {
    onChange: (published: BrunchSessionAssistant | null) => void;
  }) => {
    const { assistant, openAIVoiceConfig, holdsFor } =
      useBrunchAssistant(input);
    useLayoutEffect(() => {
      onChange({ assistant, openAIVoiceConfig, holdsFor });
    }, [assistant, openAIVoiceConfig, holdsFor, onChange]);
    useLayoutEffect(() => () => onChange(null), [onChange]);
    return null;
  },
);

/** Where Brunch's panel content says it is mounted. */
interface BrunchShownOn {
  /** The editor the content is mounted in. */
  readonly editor: SessionEditor;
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
  // The content's layout effect depends on this callback, and its call and
  // cleanup each set `shownOn` here: a new callback on each render would hide
  // and show the content until React stops the update loop.
  const show = useCallback((editor: SessionEditor) => {
    const openOn = openOnRef.current;
    setShownOn({
      editor,
      documentId:
        openOn.handleId === editor.api.document.id ? openOn.documentId : null,
    });
    return () =>
      setShownOn((current) => (current?.editor === editor ? null : current));
  }, []);
  // Content on the session's editor belongs to the session's document, even
  // when it mounted before the session or for another document on that handle.
  if (
    shownOn !== null &&
    handleId !== null &&
    shownOn.editor.api.document.id === handleId &&
    shownOn.documentId !== documentId
  ) {
    setShownOn({ editor: shownOn.editor, documentId });
  }
  // Brunch is shown for the document the content belongs to, not for the
  // editor handle: a version load replaces the handle but keeps the document.
  // The session itself is keyed on the actual editor the content is in.
  const shown =
    shownOn !== null &&
    documentId !== null &&
    shownOn.documentId === documentId;

  const [published, setPublished] = useState<BrunchSessionAssistant | null>(
    null,
  );
  // A publication counts only while it holds for the session's props: a
  // session given props it does not hold for publishes again only in a layout
  // effect after its next commit, and until then no consumer renders or runs
  // an effect with the previous session's assistant, which the provider's
  // tests check for each input that decides it.
  const { assistant, openAIVoiceConfig } =
    session !== null && published?.holdsFor(session) === true
      ? published
      : noAssistant;
  const host = useMemo(() => ({ assistant, show }), [assistant, show]);

  return (
    <BrunchAssistantContext value={host}>
      {/* Remounted for another actor or endpoint, whose session shares none
          of the hook's state; kept across any other change, so a version
          load or the pointer storing the conversation keeps the turn. */}
      {session === null ? null : (
        <BrunchSession
          key={brunchSessionScopeKeyOf(session)}
          {...session}
          selected={shown}
          pluginEditor={shown ? shownOn.editor : null}
          onChange={setPublished}
        />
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
