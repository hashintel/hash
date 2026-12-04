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
 * Runs Brunch's assistant for one session and hands what it returns to the
 * provider. Memoised: its props come from the app's render, so the provider's
 * own update on each hand-over does not render it again.
 */
const BrunchSession = memo(
  ({
    onChange,
    ...input
  }: Parameters<typeof useBrunchAssistant>[0] & {
    onChange: (assistant: BrunchAssistant) => void;
  }) => {
    const { assistant, openAIVoiceConfig } = useBrunchAssistant(input);
    useLayoutEffect(() => {
      onChange({ assistant, openAIVoiceConfig });
    }, [assistant, openAIVoiceConfig, onChange]);
    useLayoutEffect(() => () => onChange(noAssistant), [onChange]);
    return null;
  },
);

/** Where Brunch's panel content says it is mounted. */
interface BrunchShownOn {
  /** The editor handle the content shows Brunch on. */
  readonly handleId: string;
  /** The session's open document when the content mounted. */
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
  // Read by `show` when the content mounts, which happens in a layout effect
  // that runs before this component's own; an insertion effect runs first.
  const documentIdRef = useRef(documentId);
  useInsertionEffect(() => {
    documentIdRef.current = documentId;
  }, [documentId]);

  const [shownOn, setShownOn] = useState<BrunchShownOn | null>(null);
  const show = useCallback((handleId: string) => {
    setShownOn({ handleId, documentId: documentIdRef.current });
    return () =>
      setShownOn((current) =>
        current?.handleId === handleId ? null : current,
      );
  }, []);
  // Brunch is shown for the document the content mounted on, not for the
  // editor handle: a version load replaces the handle but keeps the document,
  // and its new content marks itself shown only after that render, so keying
  // on the handle would drop `selected` for a render and rebuild the session,
  // losing the turn in progress.
  const shown =
    shownOn !== null &&
    documentId !== null &&
    shownOn.documentId === documentId;

  const [{ assistant, openAIVoiceConfig }, setAssistant] =
    useState<BrunchAssistant>(noAssistant);
  const hasSession = session !== null;
  const host = useMemo(
    () => ({ assistant: hasSession ? assistant : null, show }),
    [hasSession, assistant, show],
  );

  return (
    <BrunchAssistantContext value={host}>
      {session === null ? null : (
        <BrunchSession {...session} selected={shown} onChange={setAssistant} />
      )}
      {typeof children === "function"
        ? children({
            shown,
            openAIVoiceConfig: hasSession ? openAIVoiceConfig : null,
          })
        : children}
    </BrunchAssistantContext>
  );
};
