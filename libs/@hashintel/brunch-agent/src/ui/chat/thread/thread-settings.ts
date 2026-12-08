import { createContext, type ComponentType, type RefObject } from "react";

/** Where in a message the thread places a host-drawn piece, in the order it draws them. */
export type ThreadPiecePlace =
  /** The whole note; a host without a note of its own draws `ThreadSystemNote`. */
  | "system-note"
  /** Under the user's bubble. */
  | "after-user-text"
  /** Before an assistant message's written answer. */
  | "before-answer"
  /** After the written answer, before how the turn ended. */
  | "after-answer";

/**
 * What the thread hands a host-drawn piece: primitive values only, so a
 * memoised piece of a finished message never sees a new prop.
 */
export type ThreadPieceProps = {
  readonly messageId: string;
  readonly place: ThreadPiecePlace;
  /** The message is still being written: running, or waiting on a decision. */
  readonly active: boolean;
  /** The message ended by a Stop. */
  readonly stopped: boolean;
};

/** The thread's callbacks, read only when the person acts. */
export type ThreadCallbacks = {
  readonly onRetry?: (prompt: string) => void;
  readonly onCopyError?: (error: unknown) => void;
};

/**
 * Names a running tool call for the status under an answer. A context of its
 * own, so a new one renders only those statuses.
 */
export const ToolStatusLabelContext = createContext<
  ((toolName: string) => string | undefined) | undefined
>(undefined);

export type ThreadSettings = {
  readonly HostPiece: ComponentType<ThreadPieceProps> | undefined;
  readonly offersRetry: boolean;
  /** What the thread says while it works and names nothing more specific. */
  readonly workingLabel: string;
  readonly callbacks: RefObject<ThreadCallbacks>;
};

export const ThreadSettingsContext = createContext<ThreadSettings>({
  HostPiece: undefined,
  offersRetry: false,
  workingLabel: "Working…",
  callbacks: { current: {} },
});
