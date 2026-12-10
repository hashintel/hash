import { createContext, type ComponentType, type RefObject } from "react";

import type { ThreadPrimitive } from "@assistant-ui/react";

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

export type ThreadProps = Omit<
  ThreadPrimitive.Root.Props,
  "asChild" | "children" | "onScroll"
> & {
  /**
   * Draws what the thread places but doesn't draw itself. Must be a stable
   * component: the thread draws nothing in those places without it.
   */
  readonly HostPiece?: ComponentType<ThreadPieceProps>;
  /** Offers "Retry answer"; called with the text of the user message the answer replied to. */
  readonly onRetry?: (prompt: string) => void;
  /** "Copy answer" failed. */
  readonly onCopyError?: (error: unknown) => void;
  /**
   * Names a tool call still running after an answer's text is finished, for
   * the status under the answer. Undefined falls back to `workingLabel`.
   */
  readonly toolStatusLabel?: (toolName: string) => string | undefined;
  /** What the thread says while it works and names nothing more specific. Defaults to "Working…". */
  readonly workingLabel?: string;
  /**
   * Goes up each time this page's person sends, from the composer or from
   * anywhere else; the thread takes the reader to the end when it changes.
   */
  readonly sendCount?: number;
};

/** The thread's callbacks, read only when the person acts. */
export type ThreadCallbacks = Pick<ThreadProps, "onRetry" | "onCopyError">;

/**
 * Names a running tool call for the status under an answer. A context of its
 * own, so a new one renders only those statuses.
 */
export const ToolStatusLabelContext =
  createContext<ThreadProps["toolStatusLabel"]>(undefined);

export type ThreadSettings = {
  readonly HostPiece: ThreadProps["HostPiece"];
  readonly offersRetry: boolean;
  readonly callbacks: RefObject<ThreadCallbacks>;
} & Required<Pick<ThreadProps, "workingLabel">>;

export const ThreadSettingsContext = createContext<ThreadSettings>({
  HostPiece: undefined,
  offersRetry: false,
  workingLabel: "Working…",
  callbacks: { current: {} },
});
